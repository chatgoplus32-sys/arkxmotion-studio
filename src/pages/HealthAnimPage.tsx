/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  downloadNexabotResult,
  pollNexabotJob,
  runWithNexabotThrottleRetry,
  saveNexabotResult,
  submitNexabot,
  compressForApi
} from '@/lib/nexabot';
import { chargeNexabotWallet, refundNexabotWallet, NEXABOT_PRICE_FALLBACK } from '@/lib/nexabotWallet';
import {
  BAHASA_ANIMATION,
  BAHASA_ANIMATION_DEFAULT,
  DURASI_ANIMATION,
  DURASI_ANIMATION_DEFAULT,
  GAYA_ANIMATION,
  GAYA_ANIMATION_DEFAULT,
  MAKS_PROMPT_ANIMATION,
  SUBTITLE_ANIMATION,
  SUBTITLE_ANIMATION_DEFAULT,
  bahasaAnimation,
  estimasiBiayaAnimation,
  gayaAnimation,
  jumlahSceneAnimation,
  labelGayaTampil,
  subtitleAnimation,
  terapkanGayaAnimation,
  validasiPromptAnimation,
  type DurasiAnimation,
} from '@/lib/animationGenerator';
import { startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks';
import { runNexabotJobWithSessionFallback } from '@/pages/image-to-video/nexabotSessionFallback';
import { concatVideosFFmpeg, replaceVideoAudioFFmpeg } from '@/lib/ffmpeg-compress';
import { uploadBlobToCdn } from '@/lib/cdn';
import { fetchVideoFile } from '@/lib/videoChunks';
import {
  potongVoiceoverOmni,
  susunPromptVideoOmni,
  susunPromptVideoNarasiBebas,
  pastikanKarakterKonsisten,
  MAKS_KATA_VOICEOVER,
  NARASI_VOICE_OPTIONS,
  DEFAULT_NARASI_VOICE,
  isNarasiVoiceId,
  type NarasiVoiceId,
} from '@/lib/omniScript';
import {
  callGeminiRelay,
  tanganiErrorApi,
  muatStatusAiServer,
  Type,
} from '@/lib/geminiRelay';
import { CopyButton } from '@/components/CopyButton';
import './health-anim.css';
import { useAuthStore } from '@/stores/authStore';
import { Lightbulb, FileText, Image as ImageIcon, Sparkles, Loader2, Check, Copy, X, ArrowRight, ArrowLeft, PlayCircle, List, Trash2, AlertCircle, Video, ScanSearch, Upload, ShoppingBag, Plus, Zap, ImagePlay, KeyRound, Lock } from 'lucide-react';


// ============================================================================
// KONFIGURASI SISTEM
// ============================================================================

// ============================================================================
// HELPER COMPONENTS
// ============================================================================
const ProgressBar = ({ progress, loading }: { progress: number; loading: boolean }) => {
  if (!loading && progress === 0) return null;
  return (
    <div className="w-full mt-4 flex flex-col gap-2 anim-fade-in">
      <div className="flex justify-between text-xs text-slate-500 font-bold">
        <span>{progress === 100 ? 'Selesai!' : 'Memproses...'}</span>
        <span>{progress}%</span>
      </div>
      <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden shadow-inner">
        <div className="bg-indigo-600 h-2 rounded-full transition-all duration-300 ease-out" style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
};

// ============================================================================
// VIEW: HEALTH ANIM TOOL (MAIN APP)
// ============================================================================
const HealthAnimTool = () => {
  const [activeTab, setActiveTab] = useState('ideas');
  const authToken = useAuthStore((state) => state.token);
  const authUser = useAuthStore((state) => state.user);
  const [appError, setAppError] = useState('');
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  // Pengaturan AI: kunci Gemini dikelola admin di System Settings (app_settings 'studio_gemini_key')
  // dan dipanggil lewat relay /api/public/studio-ai — member tidak pernah menyimpan key sendiri.
  // Pengaturan model di halaman ini hanya bisa diubah admin; member melihat versi read-only.
  const pengaturanDikunci = authUser?.role !== 'admin';
  const [aiModel, setAiModel] = useState(() => { try { return localStorage.getItem('arkxHealthModel') || 'gemini-3.1-flash-lite'; } catch { return 'gemini-3.1-flash-lite'; } });
  const [aiServer, setAiServer] = useState<{ configured: boolean | null; loading: boolean }>({ configured: null, loading: true });
  const [aiDailyCap, setAiDailyCap] = useState<number | null>(null);
  const [aiUsed, setAiUsed] = useState<number | null>(null);
  const saveAiModel = (event: React.FormEvent) => {
    event.preventDefault();
    try { localStorage.setItem('arkxHealthModel', aiModel.trim() || 'gemini-3.1-flash-lite'); } catch {}
    setAiSettingsOpen(false);
  };
  // Status kunci server (terbuka) — dipakai untuk menampilkan aktif/belum di Pengaturan AI & tombol API Key.
  const loadAiStatus = useCallback(async () => {
    const s = await muatStatusAiServer(authToken);
    setAiServer({ configured: s.configured, loading: s.loading });
    if (s.dailyCap != null) setAiDailyCap(s.dailyCap);
    if (s.used != null) setAiUsed(s.used);
  }, [authToken]);
  useEffect(() => { void loadAiStatus(); }, [loadAiStatus]);
  // Bersihkan key lama dari sesi tab (era sebelum kunci server) supaya tidak menggantung di browser pengguna.
  useEffect(() => { try { sessionStorage.removeItem('arkxHealthApiKey'); sessionStorage.removeItem('arkxHealthModel'); } catch {} }, []);
  

  // === Riset Ide Konten States ===
  const [ideaTopic, setIdeaTopic] = useState('');
  const [ideaCategory, setIdeaCategory] = useState('Anatomi Tubuh');
  const [ideas, setIdeas] = useState<any[]>([]);
  const [loadingIdeas, setLoadingIdeas] = useState(false);

  // === Google Omni Flash: pilih 3/4/6 scene → narasi + prompt tiap scene untuk digenerate di ARKX Studio ===
  const [omniIdea, setOmniIdea] = useState('');
  const [omniHookTechnique, setOmniHookTechnique] = useState('Curiosity Gap');
  const [omniAspectRatio, setOmniAspectRatio] = useState<'9:16' | '16:9'>('9:16');
  const [omniSceneCount, setOmniSceneCount] = useState(4);
  // === Mode Narasi Bebas: tempel narasi apa pun → AI deteksi tema & pecah
  // jadi langkah-langkah step by step. Mode 'topik' (kesehatan) di bawah
  // tidak diubah perilakunya; kedua mode memakai pipeline scene + video
  // (ARKX Nxbot per scene, gabung via ffmpeg) yang sama.
  const MAKS_NARASI_BEBAS = 2000;
  const [omniMode, setOmniMode] = useState<'topik' | 'narasi' | 'animasi'>('topik');
  const [omniNarasi, setOmniNarasi] = useState('');
  // === Mode Animation Generator (cermin NexaBot Animation Generator):
  // satu prompt maks 4000 karakter, 5 gaya, durasi 30/45/60, voice-over
  // 11 bahasa, subtitle Karaoke/Bold/Clean/Box/Off, switch musik.
  // Pipeline-nya batch Animasi yang sama (scene Omni 15 detik); mode
  // topik/narasi lama tidak diubah perilakunya.
  const [animPrompt, setAnimPrompt] = useState('');
  const [animGaya, setAnimGaya] = useState(GAYA_ANIMATION_DEFAULT);
  // Snapshot gaya saat scene Animation Generator dibuat, supaya label
  // panel hasil tidak ikut berubah bila pilihan gaya diganti sesudahnya.
  const [animGayaScene, setAnimGayaScene] = useState(GAYA_ANIMATION_DEFAULT);
  const [animDurasi, setAnimDurasi] = useState<DurasiAnimation>(DURASI_ANIMATION_DEFAULT);
  const [animBahasa, setAnimBahasa] = useState(BAHASA_ANIMATION_DEFAULT);
  const [animVoiceOn, setAnimVoiceOn] = useState(true);
  const [animSubtitle, setAnimSubtitle] = useState(SUBTITLE_ANIMATION_DEFAULT);
  const [animMusikOn, setAnimMusikOn] = useState(true);
  const [omniTema, setOmniTema] = useState('');
  // Satu voice TTS yang sama dipakai untuk semua scene Narasi Bebas. Audio
  // bawaan model video diganti supaya identitas narator tidak berubah.
  const [omniNarasiVoice, setOmniNarasiVoice] = useState<NarasiVoiceId>(() => {
    try {
      const tersimpan = localStorage.getItem('arkxHealthNarasiVoice');
      return isNarasiVoiceId(tersimpan) ? tersimpan : DEFAULT_NARASI_VOICE;
    } catch {
      return DEFAULT_NARASI_VOICE;
    }
  });
  const pilihOmniNarasiVoice = (voice: NarasiVoiceId) => {
    setOmniNarasiVoice(voice);
    try { localStorage.setItem('arkxHealthNarasiVoice', voice); } catch {}
  };
  // Preview suara: dengar contoh narator terpilih sebelum generate.
  const [loadingPreviewVoice, setLoadingPreviewVoice] = useState(false);
  const [previewVoiceUrl, setPreviewVoiceUrl] = useState('');
  const previewVoiceUrlRef = useRef('');
  // Subtitle otomatis dibakar ke tiap scene Narasi Bebas (bisa dimatikan).
  const [omniSubtitle, setOmniSubtitle] = useState<boolean>(() => {
    try { return localStorage.getItem('arkxHealthNarasiSubtitle') !== '0'; } catch { return true; }
  });
  const pilihOmniSubtitle = (aktif: boolean) => {
    setOmniSubtitle(aktif);
    try { localStorage.setItem('arkxHealthNarasiSubtitle', aktif ? '1' : '0'); } catch {}
  };
  // Foto karakter referensi (opsional): dikirim sebagai ingredient i2v yang
  // sama ke semua scene agar wajah/pakaian karakter konsisten.
  const [omniKarakterFoto, setOmniKarakterFoto] = useState<File | null>(null);
  const [omniKarakterPreview, setOmniKarakterPreview] = useState('');
  const omniKarakterPreviewRef = useRef('');
  const omniKarakterMediaRef = useRef<{ file: File; dataUri: string } | null>(null);
  // Musik latar (opsional): file audio milik user, dicampur pelan di bawah
  // narator tiap scene dengan fade in/out.
  const [omniMusik, setOmniMusik] = useState<File | null>(null);
  const [omniMusikVolume, setOmniMusikVolume] = useState(15);
  const pilihOmniMusik = (file: File | null) => {
    if (file && !file.type.startsWith('audio/')) {
      setAppError('Musik latar harus berupa file audio (mp3/wav/m4a).');
      return;
    }
    if (file && file.size > 20 * 1024 * 1024) {
      setAppError('Musik latar maksimal 20MB.');
      return;
    }
    setOmniMusik(file);
  };
  // Caption + hashtag siap posting, dibuat AI dari narasi/scene.
  const [omniCaption, setOmniCaption] = useState<{ judul: string; caption: string; hashtags: string[] } | null>(null);
  const [loadingCaption, setLoadingCaption] = useState(false);
  const [captionTersalin, setCaptionTersalin] = useState(false);
  const pilihOmniKarakterFoto = (file: File | null) => {
    if (file && !file.type.startsWith('image/')) {
      setAppError('Foto karakter harus berupa gambar.');
      return;
    }
    if (file && file.size > 10 * 1024 * 1024) {
      setAppError('Foto karakter maksimal 10MB.');
      return;
    }
    if (omniKarakterPreviewRef.current) URL.revokeObjectURL(omniKarakterPreviewRef.current);
    omniKarakterPreviewRef.current = file ? URL.createObjectURL(file) : '';
    omniKarakterMediaRef.current = null;
    setOmniKarakterFoto(file);
    setOmniKarakterPreview(omniKarakterPreviewRef.current);
  };
  const [omniScenes, setOmniScenes] = useState<{ scene: number; role: string; voiceover: string; visual: string; video_prompt: string }[]>([]);
  // Sumber scene yang sedang tampil. Ini penting bila user berpindah tab mode
  // setelah scene dibuat: perlakuan suara mengikuti asal scene, bukan tab aktif.
  const [omniScenesSource, setOmniScenesSource] = useState<'topik' | 'narasi' | 'animasi' | null>(null);
  const [loadingScenes, setLoadingScenes] = useState(false);
  const [omniVideo, setOmniVideo] = useState<{ url: string; interactionId: string; aspectRatio: string } | null>(null);
  const [loadingOmni, setLoadingOmni] = useState(false);
  const [omniStatus, setOmniStatus] = useState('');
  // Info diagnosa: model Gemini mana yang dipakai, berapa lama, atau pesan error aslinya.
  const [aiCallInfo, setAiCallInfo] = useState<{ status: 'ok' | 'error'; model: string; ms: number; pesan?: string; dicoba: string[] } | null>(null);
  const [omniConfirmOpen, setOmniConfirmOpen] = useState(false);
  const [omniBatchModel, setOmniBatchModel] = useState<'omni_flash' | 'omni_lama'>('omni_flash');
  const [loadingBridge, setLoadingBridge] = useState(false);
  const [omniConfirmMode, setOmniConfirmMode] = useState<'single' | 'batch'>('single');
  const omniVideoUrl = useRef('');
  // ── Batch scene: generate 1 video per scene (3/4/6), lalu gabung via ffmpeg ──
  interface OmniBatchScene { scene: number; role: string; status: 'idle' | 'running' | 'done' | 'error'; url?: string; jobId?: string; error?: string; perluFinishingUlang?: boolean }
  const [omniBatch, setOmniBatch] = useState<OmniBatchScene[]>([]);
  const [loadingOmniBatch, setLoadingOmniBatch] = useState(false);
  const [mergingBatch, setMergingBatch] = useState(false);
  const [omniBatchStatus, setOmniBatchStatus] = useState('');
  const [omniMerged, setOmniMerged] = useState<{ url: string; scenes: number } | null>(null);
  const mergedVideoUrlRef = useRef('');
  // Voice dikunci saat batch Narasi Bebas dimulai. Retry scene gagal memakai
  // voice yang sama walaupun pilihan di UI sempat diganti setelah batch jalan.
  const [omniBatchVoice, setOmniBatchVoice] = useState<NarasiVoiceId | null>(null);
  const omniBatchVoiceRef = useRef<NarasiVoiceId | null>(null);
  const narasiVoiceCacheRef = useRef(new Map<string, File>());
  const omniBatchObjectUrlsRef = useRef(new Set<string>());
  const lupakanObjectUrlBatch = (url?: string) => {
    if (!url || !omniBatchObjectUrlsRef.current.has(url)) return;
    URL.revokeObjectURL(url);
    omniBatchObjectUrlsRef.current.delete(url);
  };
  const clearOmniVideo = () => {
    if (omniVideoUrl.current) URL.revokeObjectURL(omniVideoUrl.current);
    omniVideoUrl.current = '';
    setOmniVideo(null);
  };
  const clearOmniMerged = () => {
    if (mergedVideoUrlRef.current) URL.revokeObjectURL(mergedVideoUrlRef.current);
    mergedVideoUrlRef.current = '';
    setOmniMerged(null);
  };
  const clearOmniBatch = () => {
    omniBatchObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    omniBatchObjectUrlsRef.current.clear();
    omniBatchVoiceRef.current = null;
    setOmniBatchVoice(null);
    setOmniBatch([]);
    setOmniBatchStatus('');
    clearOmniMerged();
  };
  const clearOmniScenes = () => {
    setOmniScenes([]);
    setOmniScenesSource(null);
  };
  useEffect(() => () => {
    if (omniVideoUrl.current) URL.revokeObjectURL(omniVideoUrl.current);
    if (mergedVideoUrlRef.current) URL.revokeObjectURL(mergedVideoUrlRef.current);
    omniBatchObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    omniBatchObjectUrlsRef.current.clear();
  }, []);

  // Global Style Selection for Affiliate & Custom
  const [globalPromptStyle, setGlobalPromptStyle] = useState('Microscopic 3D Pixar-style');

  // Other Tabs Data
  const [prompts, setPrompts] = useState<any[]>([]);
  const [loadingPrompts, setLoadingPrompts] = useState(false);

  const [analysisVideo, setAnalysisVideo] = useState<File | null>(null);
  const [analysisResult, setAnalysisResult] = useState<any[]>([]);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);

  const [affiliateProductPhoto, setAffiliateProductPhoto] = useState<File | null>(null);
  const [affiliatePhotoPreview, setAffiliatePhotoPreview] = useState<string | null>(null);

  // Simpan object URL sekali — revoke yang lama supaya tidak bocor memori
  const setAffiliatePhoto = (file: File | null) => {
    setAffiliateProductPhoto(file);
    setAffiliatePhotoPreview(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  };
  const [affiliateProductDesc, setAffiliateProductDesc] = useState('');
  const [affiliateIdeas, setAffiliateIdeas] = useState<any[]>([]);
  const [loadingAffiliateIdeas, setLoadingAffiliateIdeas] = useState(false);
  const [affiliateScript, setAffiliateScript] = useState<any[]>([]);
  const [loadingAffiliateScript, setLoadingAffiliateScript] = useState(false);

  const [progress, setProgress] = useState(0);
  const progressInterval = useRef<any>(null);

  const [affiliateNoOverclaim, setAffiliateNoOverclaim] = useState(false);

  // ============================================================================
  // RESET FUNCTIONS (TOMBOL BUAT BARU)
  // ============================================================================
  const resetAffiliate = () => {
    setAffiliatePhoto(null);
    setAffiliateProductDesc('');
    setAffiliateIdeas([]);
    setAffiliateScript([]);
    setPrompts([]);
    setProgress(0);
  };

  const resetAnalysis = () => {
    setAnalysisVideo(null);
    setAnalysisResult([]);
    setPrompts([]);
    setProgress(0);
  };

  // NEW: Global Reset Function
  const handleGlobalReset = () => {
    // Reset Ideas
    setIdeaTopic('');
    setIdeas([]);
    
    // Reset Omni
    setOmniIdea('');
    setOmniMode('topik');
    setOmniNarasi('');
    setOmniTema('');
    clearOmniVideo();
    clearOmniScenes();
    clearOmniBatch();
    setOmniStatus('');
    setOmniConfirmOpen(false);
    setOmniConfirmMode('single');

    // Reset Affiliate
    setAffiliatePhoto(null);
    setAffiliateProductDesc('');
    setAffiliateIdeas([]);
    setAffiliateScript([]);
    
    // Reset Analysis
    setAnalysisVideo(null);
    setAnalysisResult([]);
    
    // Reset Prompts
    setPrompts([]);
    
    // Reset Progress & Errors
    setProgress(0);
    setAppError('');
    if (progressInterval.current) clearInterval(progressInterval.current);
    
    // Optional: Reset to first tab
    setActiveTab('ideas');
  };

  useEffect(() => {
    return () => {
      if (progressInterval.current) clearInterval(progressInterval.current);
    };
  }, []);

  const startProgress = () => {
    setProgress(0);
    if (progressInterval.current) clearInterval(progressInterval.current);
    progressInterval.current = setInterval(() => {
      setProgress((prev) => Math.min(prev + Math.floor(Math.random() * 8) + 2, 95));
    }, 500);
  };

  const finishProgress = () => {
    if (progressInterval.current) clearInterval(progressInterval.current);
    setProgress(100);
    setTimeout(() => setProgress(0), 2000);
  };

  // Panggilan Gemini lewat relay server — wrapper tipis di atas lib bersama
  // (src/lib/geminiRelay.ts) yang dipakai juga oleh halaman Drama Cina.
  const callGeminiAPI = async (prompt: string, systemInstruction: string, schema: any, mediaData?: { mimeType: string, data: string }) =>
    callGeminiRelay(prompt, systemInstruction, schema, {
      model: aiModel.trim() || 'gemini-3.1-flash-lite',
      authToken,
      onCallInfo: setAiCallInfo,
      onUsed: () => setAiUsed((u) => (u == null ? u : u + 1)),
      onNeedAiSettings: () => setAiSettingsOpen(true),
      mediaData,
    });

  const handleApiError = (error: any, defaultMessage: string) => tanganiErrorApi(error, defaultMessage, setAppError);

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const base64String = (reader.result as string).split(',')[1];
        resolve(base64String);
      };
      reader.onerror = error => reject(error);
    });
  };

  // ============================================================================
  // RISET IDE KONTEN COMPREHENSIVE
  // ============================================================================
  const generateIdeas = async (isMore = false) => {
    if (!ideaTopic) return; 
    setLoadingIdeas(true); 
    startProgress(); 
    setAppError('');
    
    try {
      const promptText = `
      Lakukan riset mendalam sebagai Pakar SEO YouTube dan TikTok Indonesia. 
      Cari 4 Ide Konten Viral seputar "${ideaTopic}" dalam kategori "${ideaCategory}".
      
      PENTING:
      - Analisa tren pencarian masyarakat Indonesia terkait topik ini.
      - Berikan Hook (kalimat pertama pembuka video) yang sangat memancing rasa penasaran atau emosi (jangan kaku). Sesuaikan gaya bahasa Hook dan narasi agar natural dan secara otomatis menyesuaikan dengan konteks topik (misal: jika topiknya kesehatan wanita, gunakan gaya bahasa yang pas untuk audiens wanita, dsb).
      - PENTING MUTLAK: DILARANG KERAS membuat deskripsi visual dengan wujud manusia. Visual HARUS selalu berupa karakter animasi biologi/organ di dalam tubuh.
      - Berikan deskripsi visual kasar untuk video 3D Animasi.
      - Berikan alasan rasional mengapa ide ini memiliki potensi viral (berdasarkan masalah umum/psikologi audiens).
      - Jika ada ide yang sudah pernah di-generate sebelumnya, berikan ide ${isMore ? 'YANG BARU DAN BERBEDA DARI SEBELUMNYA' : 'yang fresh'}.
      `;

      const systemInstruction = "Anda adalah Pakar SEO Konten Medis & Kesehatan Viral di Indonesia. Berikan output dalam bahasa Indonesia yang luwes dan mudah dimengerti.";
      
      const schema = {
        type: Type.OBJECT,
        properties: {
          ideas: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                hook: { type: Type.STRING },
                visual_idea: { type: Type.STRING },
                viral_reason: { type: Type.STRING }
              },
              required: ["title", "hook", "visual_idea", "viral_reason"]
            }
          }
        },
        required: ["ideas"]
      };

      const parsed = await callGeminiAPI(promptText, systemInstruction, schema);
      if (parsed?.ideas) {
        if (isMore) {
          setIdeas(prev => [...prev, ...parsed.ideas]);
        } else {
          setIdeas(parsed.ideas);
        }
      }
    } catch (e) { 
      handleApiError(e, "Gagal meriset ide konten."); 
    } finally { 
      finishProgress(); 
      setLoadingIdeas(false); 
    }
  };

  // ============================================================================
  // GOOGLE OMNI FLASH VIDEO — paid request requires a separate confirmation
  // ============================================================================
  const generateOmniFlash = () => {
    if (!omniIdea.trim() || loadingOmni || loadingOmniBatch) return;
    setAppError('');
    if (!authToken) {
      setAppError('Login dulu untuk membuat video dengan saldo ARKX Nxbot.');
      return;
    }
    setOmniConfirmMode('single');
    setOmniConfirmOpen(true);
  };

  const confirmOmniFlash = async () => {
    if (loadingOmni) return;
    setOmniConfirmOpen(false);
    setLoadingOmni(true);
    setAppError('');
    clearOmniVideo();
    const token = authToken;
    if (!token) {
      setAppError('Login dulu untuk membuat video dengan saldo ARKX Nxbot.');
      setLoadingOmni(false);
      return;
    }
    const admin = authUser?.role === 'admin';
    let tiketPotong: number | null = null;
    let jobTerakhir = '';
    // Daftarkan sebagai task berjalan: KeepAliveRoutes tidak akan membuang tab
    // ini saat user pindah menu, dan header menampilkan progresnya. Task ini
    // ephemeral (poll ARKX Nxbot tidak bisa dilanjutkan setelah reload).
    const taskId = startGenerationTask({
      page: 'arkx-health',
      model: 'Omni Flash 1.2',
      prompt: omniIdea.trim(),
      provider: 'nexabot',
    });
    try {
      // 1/3 — potong saldo ARKX Nxbot (gratis untuk admin / paket Unlimited).
      if (!admin) {
        setOmniStatus('Memotong saldo ARKX Nxbot...');
        const potong = await chargeNexabotWallet(token, 't2v');
        tiketPotong = potong.usageId ?? null;
        if (!potong.unlimited && potong.deducted > 0) {
          setOmniStatus(`Saldo ARKX Nxbot terpotong ${new Intl.NumberFormat('id-ID').format(potong.deducted)}.`);
        }
      }

      // 2/3 — submit + poll + simpan hasil, semuanya lewat relay ARKX Nxbot.
      const url = await runNexabotJobWithSessionFallback<string>(
        async (auth, via) => {
          // Jalur orchestrator 4 session untuk kunci server: saldo yang sudah
          // dipotong dipakai sebagai tiket (tanpa potong kedua).
          if (auth.master && (tiketPotong || admin)) {
            const { runOrchestratedNexabotJob } = await import('@/lib/nexabotOrchestrator')
            const url = await runOrchestratedNexabotJob({
              token,
              model: 't2v',
              payload: {
                mode: 't2v',
                prompt: omniIdea.trim(),
                ratio: omniAspectRatio === '9:16' ? 2 : 1,
                resolution: 720,
                duration: 15,
              },
              chargeUsageId: tiketPotong,
              isAdmin: admin,
              onEnqueued: (jobId) => {
                tiketPotong = null
                jobTerakhir = `orc-${jobId}`
                setOmniStatus(`Masuk antrean server #${jobId}...`)
              },
              onProgress: (job) => setOmniStatus(`Antrean server: ${job.queueStatus}...`),
            })
            if (url) return url
          }
          setOmniStatus(`Mengirim permintaan video ke ARKX Nxbot (${via})...`);
          const submit = await runWithNexabotThrottleRetry(
            () =>
              submitNexabot(
                {
                  mode: 't2v',
                  prompt: omniIdea.trim(),
                  // Upstream: ratio 1 = 16:9, 2 = 9:16.
                  ratio: omniAspectRatio === '9:16' ? 2 : 1,
                  resolution: 720,
                  duration: 15
                },
                auth,
                {
                  onRetry: ({ status, delayMs, message }) => {
                    setOmniStatus(`${message}${status ? ` (HTTP ${status})` : ''} — submit diulang dalam ${Math.ceil(delayMs / 1000)}s...`);
                  }
                }
              ),
            {
              onThrottle: (waitSeconds) => {
                setOmniStatus(`Server ARKX Nxbot sedang dibatasi upstream — menunggu ${waitSeconds}s lalu submit otomatis...`);
              }
            }
          );
          if (!submit.ok || !submit.jobId) throw new Error(submit.error || 'ARKX Nxbot gagal membuat job video.');
          jobTerakhir = submit.jobId;

          setOmniStatus('Video sedang dibuat ARKX Nxbot (biasanya 1-3 menit)...');
          await pollNexabotJob(
            submit.jobId,
            auth,
            (msg) => setOmniStatus(msg),
            {
              onRetry: ({ status, delayMs, message }) => {
                setOmniStatus(`${message}${status ? ` (HTTP ${status})` : ''} — coba lagi dalam ${Math.ceil(delayMs / 1000)}s...`);
              }
            }
          );

          // 3/3 — simpan permanen di server; fallback ke URL unduhan ARKX Nxbot.
          setOmniStatus('Menyimpan video ke server...');
          const saved = await saveNexabotResult(submit.jobId, auth, `arkx-health-${submit.jobId}.mp4`);
          if (saved.ok && saved.url) return saved.url;

          const unduh = await downloadNexabotResult(submit.jobId, auth);
          if (!unduh.ok || !unduh.url) throw new Error(unduh.error || 'Hasil video ARKX Nxbot tidak bisa diunduh.');
          return unduh.url;
        },
        {
          master: true,
          ticket: tiketPotong,
          hooks: {
            log: (msg, level) => console.log('[arkx-health/nexabot]', level || 'info', msg),
            notify: () => {}
          }
        }
      );

      if (url.startsWith('blob:')) omniVideoUrl.current = url;
      setOmniVideo({ url, interactionId: jobTerakhir, aspectRatio: omniAspectRatio });
      setOmniStatus('Video siap diputar dan diunduh.');
    } catch (error: any) {
      const pesan = error?.message || 'Pembuatan video belum berhasil.';
      // Gagal di tengah jalan → kembalikan saldo yang sudah terpotong.
      let catatanRefund = '';
      if (tiketPotong != null && !admin) {
        const sisa = await refundNexabotWallet(token, tiketPotong).catch(() => null);
        if (sisa !== null) catatanRefund = ' Saldo ARKX Nxbot yang terpotong sudah dikembalikan.';
      }
      setAppError(`${pesan}${catatanRefund}`);
      setOmniStatus('');
    } finally {
      removeActiveTask(taskId);
      setLoadingOmni(false);
    }
  };

  // ============================================================================
  // BATCH SCENE: N scene (3/4/6) → N video 15 detik (1 per scene, berurutan)
  // → gabung otomatis via ffmpeg.wasm menjadi satu video N×15 detik.
  // Setiap scene memotong saldo ARKX Nxbot sendiri (Rp 150/video, gratis untuk
  // admin/Unlimited) dan di-refund otomatis bila gagal.
  // ============================================================================
  const generateOmniBatch = () => {
    if (loadingOmniBatch || loadingOmni || loadingScenes) return;
    if (omniScenes.length === 0) return;
    setAppError('');
    if (!authToken) {
      setAppError('Login dulu untuk membuat video dengan saldo ARKX Nxbot.');
      return;
    }
    setOmniConfirmMode('batch');
    setOmniConfirmOpen(true);
  };

  const mergeBatchVideos = async (urls: string[]) => {
    if (urls.length < 2) return;
    const batchId = animasiBatchIdRef.current;
    if (batchId && authToken) {
      setMergingBatch(true);
      setAppError('');
      setOmniBatchStatus('Menggabungkan scene di server (background)… tab boleh ditinggal.');
      try {
        const res = await fetch(`/api/animasi/batches/${batchId}/merge`, {
          method: 'POST', headers: { Authorization: `Bearer ${authToken}` },
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || 'Gagal mengantrekan gabungan di server');
        pantauBatchServer(batchId);
      } catch (e: any) {
        setMergingBatch(false);
        setAppError(`Gagal mengantrekan gabungan: ${e?.message || e}`);
      }
      return;
    }
    setMergingBatch(true);
    setAppError('');
    try {
      const files: File[] = [];
      for (let i = 0; i < urls.length; i++) {
        setOmniBatchStatus(`Mengunduh scene ${i + 1}/${urls.length} untuk digabung…`);
        files.push(await fetchVideoFile(urls[i], `scene_${i + 1}.mp4`));
      }
      setOmniBatchStatus('Menggabungkan semua scene via ffmpeg…');
      const merged = await concatVideosFFmpeg(files, (msg) => setOmniBatchStatus(msg));
      const mergedUrl = URL.createObjectURL(merged);
      if (mergedVideoUrlRef.current) URL.revokeObjectURL(mergedVideoUrlRef.current);
      mergedVideoUrlRef.current = mergedUrl;
      setOmniMerged({ url: mergedUrl, scenes: urls.length });
      setOmniBatchStatus(`Gabungan ${urls.length} scene selesai — ${urls.length * 15} detik.`);
    } catch (e: any) {
      setAppError(`Video per scene berhasil dibuat, tetapi gagal digabung: ${e?.message || e}. Masing-masing scene bisa diunduh terpisah di bawah.`);
      setOmniBatchStatus('');
    } finally {
      setMergingBatch(false);
    }
  };

  // Omni Flash tidak melihat narasi kalau prompt-nya tidak memuatnya —
  // injeksikan kalimat voiceover Bahasa Indonesia ke prompt video agar
  // audionya berbahasa Indonesia (bukan Inggris default). Dilewati bila
  // prompt sudah memuat arahan voiceover Indonesia.
  const buildOmniVideoPromptWithVoice = (prompt: string, voiceover: string) =>
    susunPromptVideoOmni(prompt, potongVoiceoverOmni(voiceover));

  /**
   * Buat voice-over Narasi Bebas dari endpoint TTS server yang sudah ada.
   * Voice dan delivery selalu sama untuk semua scene; hasilnya di-cache agar
   * retry scene tidak memanggil TTS lagi untuk teks yang sama.
   */
  const buatVoiceoverNarasi = async (teks: string, voice: NarasiVoiceId): Promise<File> => {
    const bersih = potongVoiceoverOmni(teks);
    if (!bersih) throw new Error('Teks voiceover scene kosong.');
    const kunciCache = `${voice}\nnatural\n${bersih}`;
    const tersimpan = narasiVoiceCacheRef.current.get(kunciCache);
    if (tersimpan) return tersimpan;

    const respons = await fetch('/api/tts', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: bersih, voice, delivery: 'natural' }),
    });
    if (!respons.ok) {
      const data = await respons.json().catch(() => null);
      const kode = String(data?.error || '');
      if (respons.status === 401) throw new Error('Sesi login berakhir. Login ulang lalu coba lagi.');
      if (respons.status === 403) throw new Error('Voice-over tetap hanya tersedia untuk member Pro/admin.');
      if (respons.status === 429 || kode === 'tts_quota' || kode === 'rate_limited') {
        throw new Error('Kuota voice-over sedang penuh. Tunggu sebentar lalu ulangi scene yang gagal.');
      }
      if (respons.status === 503 || kode === 'tts_not_configured') {
        throw new Error('Kunci Gemini server untuk voice-over belum diisi admin.');
      }
      throw new Error('Voice-over tetap gagal dibuat. Coba lagi sebentar lagi.');
    }

    const blob = await respons.blob();
    if (!blob.size) throw new Error('Voice-over tetap kosong.');
    const berkas = new File([blob], `narasi-${voice.toLowerCase()}.wav`, { type: blob.type || 'audio/wav' });
    narasiVoiceCacheRef.current.set(kunciCache, berkas);
    return berkas;
  };

  /** Putar contoh suara narator terpilih (memakai cache TTS yang sama). */
  const dengarPreviewVoice = async () => {
    if (loadingPreviewVoice) return;
    setLoadingPreviewVoice(true);
    setAppError('');
    try {
      const berkas = await buatVoiceoverNarasi(
        `Halo, ini contoh suara ${omniNarasiVoice}. Suara ini akan dipakai tetap untuk semua scene narasi kamu.`,
        omniNarasiVoice,
      );
      if (previewVoiceUrlRef.current) URL.revokeObjectURL(previewVoiceUrlRef.current);
      const url = URL.createObjectURL(berkas);
      previewVoiceUrlRef.current = url;
      setPreviewVoiceUrl(url);
    } catch (e: any) {
      setAppError(e?.message || 'Preview suara gagal dibuat.');
    } finally {
      setLoadingPreviewVoice(false);
    }
  };

  /** Buat judul + caption + hashtag siap posting dari narasi/scene. */
  const buatCaptionHashtag = async () => {
    if (loadingCaption) return;
    const bahan = omniScenes.length
      ? omniScenes.map((sc) => sc.voiceover).join(' ')
      : (omniNarasi.trim() || omniIdea.trim());
    if (!bahan) {
      setAppError('Buat narasi/scene dulu, baru caption bisa dibuat.');
      return;
    }
    setLoadingCaption(true);
    setAppError('');
    setCaptionTersalin(false);
    try {
      const prompt = `Buat paket posting media sosial Bahasa Indonesia untuk video pendek berikut.
Tema: ${omniTema || 'umum'}
Isi narasi: ${bahan.slice(0, 1500)}

Aturan:
- judul: maksimal 8 kata, menarik, tanpa clickbait berlebihan dan tanpa klaim kesehatan berlebihan.
- caption: 2-3 kalimat singkat yang mengajak menonton sampai habis dan berinteraksi (komentar/simpan/bagikan), nada santai.
- hashtags: 8-12 hashtag relevan Bahasa Indonesia/Inggris campuran, tanpa spasi, diawali tanda pagar.`;
      const schema = {
        type: Type.OBJECT,
        properties: {
          judul: { type: Type.STRING },
          caption: { type: Type.STRING },
          hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['judul', 'caption', 'hashtags'],
      };
      const parsed = await callGeminiAPI(prompt, 'Kamu penulis caption media sosial Bahasa Indonesia. Output JSON sesuai skema.', schema);
      const hashtags = (Array.isArray(parsed?.hashtags) ? parsed.hashtags : [])
        .map((h: any) => String(h || '').trim().replace(/\s+/g, ''))
        .filter(Boolean)
        .map((h: string) => (h.startsWith('#') ? h : `#${h}`))
        .slice(0, 12);
      setOmniCaption({
        judul: String(parsed?.judul || '').trim(),
        caption: String(parsed?.caption || '').trim(),
        hashtags,
      });
    } catch (e: any) {
      handleApiError(e, 'Caption gagal dibuat.');
    } finally {
      setLoadingCaption(false);
    }
  };

  const salinCaption = async () => {
    if (!omniCaption) return;
    const teks = [omniCaption.judul, omniCaption.caption, omniCaption.hashtags.join(' ')]
      .filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(teks);
      setCaptionTersalin(true);
    } catch {
      setAppError('Gagal menyalin caption. Salin manual dari teks di bawah.');
    }
  };

  // ── Batch server: dibuat di /api/animasi, dipantau dari sini ─────────────
  // Tab boleh ditutup; worker server melanjutkan. Progres dibaca ulang dari
  // server tiap 3 detik, dan batch terakhir disambung lagi setelah reload.
  const animasiBatchIdRef = useRef<number | null>(null);
  const animasiPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (animasiPollRef.current) clearInterval(animasiPollRef.current); }, []);

  const petakanSceneServer = (batch: any): OmniBatchScene[] =>
    (batch.scenes || []).map((x: any, i: number) => ({
      scene: batch.input?.scenes?.[i]?.scene ?? i + 1,
      role: batch.input?.scenes?.[i]?.role ?? '',
      status: x.status === 'done' ? 'done' : x.status === 'error' || x.status === 'stopped' ? 'error' : x.status === 'generating' ? 'running' : 'idle',
      url: x.final_url || undefined,
      error: x.error || undefined,
      perluFinishingUlang: x.perlu_finishing_ulang === true,
    }));

  const pantauBatchServer = (batchId: number) => {
    if (animasiPollRef.current) clearInterval(animasiPollRef.current);
    const tick = async () => {
      try {
        const res = await fetch(`/api/animasi/batches/${batchId}`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const data = await res.json().catch(() => null);
        const batch = data?.batch;
        if (!res.ok || !batch) throw new Error(data?.error || `HTTP ${res.status}`);
        setOmniBatch(petakanSceneServer(batch));
        const selesai = (batch.scenes || []).filter((x: any) => x.status === 'done').length;
        const aktif = (batch.scenes || []).filter((x: any) => x.status === 'generating').length;
        if (batch.merge_status === 'queued' || batch.merge_status === 'running') {
          setMergingBatch(true);
          setOmniBatchStatus('Menggabungkan scene di server (background)… tab boleh ditinggal.');
          return;
        }
        setMergingBatch(false);
        if (batch.status === 'queued' || batch.status === 'running' || batch.status === 'stopping') {
          setOmniBatchStatus(batch.status === 'stopping'
            ? 'Menghentikan batch di server…'
            : `Berjalan di server: ${selesai}/${batch.scenes.length} scene selesai${aktif ? ` · ${aktif} sedang dibuat` : ''}. Tab boleh ditinggal.`);
          return;
        }
        if (animasiPollRef.current) clearInterval(animasiPollRef.current);
        animasiPollRef.current = null;
        setLoadingOmniBatch(false);
        if (batch.merged_url) {
          setOmniMerged({ url: batch.merged_url, scenes: selesai });
          setOmniBatchStatus(`Gabungan ${selesai} scene selesai di server — ${batch.scenes.length * 15} detik.`);
          try { localStorage.removeItem('arkx-animasi.batchId'); } catch {}
        } else if (batch.status === 'stopped') {
          setOmniBatchStatus('Batch dihentikan. Scene yang belum jalan tidak ditagih; yang sudah jalan dibatalkan dari server.');
        } else {
          setAppError(batch.error || 'Batch selesai dengan kegagalan. Lihat scene yang error untuk mengulang.');
          setOmniBatchStatus(`${selesai}/${batch.scenes.length} scene berhasil.`);
        }
      } catch (e: any) {
        setOmniBatchStatus(`Memantau server… (${e?.message || 'jaringan'})`);
      }
    };
    void tick();
    animasiPollRef.current = setInterval(tick, 3000);
  };

  const hentikanBatchServer = async () => {
    const batchId = animasiBatchIdRef.current;
    if (!batchId || !authToken) return;
    setOmniBatchStatus('Menghentikan batch di server…');
    try {
      await fetch(`/api/animasi/batches/${batchId}/stop`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    } catch { /* polling akan menangkap status stopping */ }
  };

  // Sambung batch terakhir setelah reload halaman.
  useEffect(() => {
    if (!authToken) return;
    let tersimpan = '';
    try { tersimpan = localStorage.getItem('arkx-animasi.batchId') || ''; } catch {}
    const id = Number(tersimpan);
    if (!id) return;
    (async () => {
      try {
        const res = await fetch(`/api/animasi/batches/${id}`, { headers: { Authorization: `Bearer ${authToken}` } });
        const data = await res.json().catch(() => null);
        const batch = data?.batch;
        if (!res.ok || !batch) return;
        animasiBatchIdRef.current = id;
        if (Array.isArray(batch.input?.scenes) && batch.input.scenes.length) {
          setOmniScenes(batch.input.scenes.map((x: any, i: number) => ({
            scene: x.scene ?? i + 1,
            role: x.role || '',
            voiceover: x.voiceover || '',
            visual: x.visual || '',
            video_prompt: x.video_prompt || '',
          })));
          setOmniScenesSource(batch.input.useFixedVoice ? 'narasi' : 'topik');
        }
        setOmniBatch(petakanSceneServer(batch));
        if (batch.status === 'queued' || batch.status === 'running' || batch.status === 'stopping') {
          setLoadingOmniBatch(true);
          pantauBatchServer(id);
        } else if (batch.status === 'done' && batch.merged_url) {
          setOmniMerged({ url: batch.merged_url, scenes: batch.scenes.length });
        }
      } catch { /* resume gagal tidak boleh menghalangi halaman */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  const confirmOmniBatch = async () => {
    if (loadingOmniBatch) return;
    setOmniConfirmOpen(false);
    if (!authToken) {
      setAppError('Login dulu untuk membuat video dengan saldo ARKX Nxbot.');
      return;
    }
    setLoadingOmniBatch(true);
    setAppError('');
    clearOmniMerged();
    omniBatchObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    omniBatchObjectUrlsRef.current.clear();
    // Suara batch: narasi = suara narator tetap; Animation Generator
    // sama bila switch voice-over menyala.
    const voiceBatch = omniScenesSource === 'narasi' || (omniScenesSource === 'animasi' && animVoiceOn)
      ? omniNarasiVoice
      : null;
    omniBatchVoiceRef.current = voiceBatch;
    setOmniBatchVoice(voiceBatch);
    setOmniBatch(omniScenes.map((s) => ({ scene: s.scene, role: s.role, status: 'idle' as const })));
    try {
      setOmniBatchStatus('Menyiapkan foto karakter & musik…');
      const pakaiSuaraTetap = omniScenesSource === 'narasi' || (omniScenesSource === 'animasi' && animVoiceOn);
      let karakterUrl = '';
      // Animation Generator tanpa upload karakter (seperti NexaBot).
      if (omniKarakterFoto && omniScenesSource !== 'animasi') {
        const up = await uploadBlobToCdn(omniKarakterFoto, omniKarakterFoto.name);
        if (!up.ok || !up.url) throw new Error(up.error || 'Foto karakter gagal diunggah.');
        karakterUrl = up.url;
      }
      let musicUrl = '';
      if (omniMusik && (omniScenesSource !== 'animasi' || animMusikOn)) {
        const up = await uploadBlobToCdn(omniMusik, omniMusik.name);
        if (!up.ok || !up.url) throw new Error(up.error || 'Musik latar gagal diunggah.');
        musicUrl = up.url;
      }
      const scenesToSend = omniScenes.map((scene) => {
        const promptDasar = pakaiSuaraTetap || omniScenesSource === 'animasi'
          ? susunPromptVideoNarasiBebas(scene.video_prompt)
          : buildOmniVideoPromptWithVoice(scene.video_prompt, scene.voiceover);
        const promptVideo = karakterUrl ? pastikanKarakterKonsisten(promptDasar) : promptDasar;
        return { scene: scene.scene, role: scene.role, voiceover: scene.voiceover, video_prompt: promptVideo };
      });
      setOmniBatchStatus('Membuat batch di server…');
      const res = await fetch('/api/animasi/batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenes: scenesToSend,
          // Animation Generator landscape seperti NexaBot (tanpa pemilih rasio).
          aspectRatio: omniScenesSource === 'animasi' ? '16:9' : omniAspectRatio,
          model: omniBatchModel,
          useFixedVoice: pakaiSuaraTetap,
          voice: voiceBatch || '',
          delivery: 'natural',
          subtitle: omniScenesSource === 'animasi'
            ? pakaiSuaraTetap && subtitleAnimation(animSubtitle).subStyle !== 'none'
            : pakaiSuaraTetap && omniSubtitle,
          subStyle: omniScenesSource === 'animasi' ? subtitleAnimation(animSubtitle).subStyle : 'karaoke',
          subPosition: 'bottom',
          subColor: '#FFD400',
          musicUrl,
          musicVolume: omniMusikVolume / 100,
          karakterUrl,
          duration: 15,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.batch) throw new Error(data?.error || `Gagal membuat batch (HTTP ${res.status})`);
      const batchId = data.batch.id as number;
      animasiBatchIdRef.current = batchId;
      try { localStorage.setItem('arkx-animasi.batchId', String(batchId)); } catch {}
      setOmniBatchStatus('Batch berjalan di server…');
      pantauBatchServer(batchId);
    } catch (e: any) {
      setAppError(e?.message || 'Gagal memulai batch');
      setLoadingOmniBatch(false);
    }
  };

  // Salin materi affiliate ke Omni Flash batch (video per scene + gabung via
  // ffmpeg). Jumlah scene mengikuti pilihan `omniSceneCount` (3/4/6, masing-
  // masing 15 detik). Kalau jumlah & panjang voiceover sudah pas, dipakai
  // langsung; kalau tidak, Gemini menulis ulang narasinya agar muat.
  const bridgeAffiliateToOmniBatch = async () => {
    const target = omniSceneCount;
    const src = ((Array.isArray(prompts) && prompts.length ? prompts : affiliateScript) as any[]) || [];
    if (!Array.isArray(src) || src.length === 0) {
      setAppError('Belum ada prompt. Klik "Generate Prompt" dulu di tab Animasi Affiliate.');
      return;
    }
    const countWords = (text: string) => String(text || '').trim().split(/\s+/).filter(Boolean).length;
    const fits = src.length === target && src.every(item => countWords(item?.voiceover) <= 38);
    const mapScene = (item: any, i: number) => ({
      scene: Number(item?.scene) || i + 1,
      role: i === 0 ? 'Hook' : i === target - 1 ? 'CTA' : 'Penjelasan',
      voiceover: String(item?.voiceover || '').trim(),
      visual: String(item?.image_prompt || item?.visual || '').trim(),
      video_prompt: susunPromptVideoOmni(String(item?.video_prompt || item?.visual || ''), String(item?.voiceover || '')),
    });
    setAppError('');
    if (fits) {
      setOmniScenes(src.map(mapScene));
      setOmniScenesSource('topik');
      setOmniIdea((affiliateProductDesc || 'Konten affiliate').slice(0, 200));
      setOmniAspectRatio('9:16');
      setOmniBatchStatus('');
      setActiveTab('omni_flash');
      return;
    }
    setLoadingBridge(true);
    startProgress();
    try {
      const mediaData = affiliateProductPhoto
        ? { mimeType: affiliateProductPhoto.type, data: await fileToBase64(affiliateProductPhoto) }
        : undefined;
      const sourceText = src.map((item: any, i: number) =>
        `Scene ${i + 1}\nVisual: ${item?.visual || item?.image_prompt || ''}\nVoiceover: ${item?.voiceover || ''}\nVideo prompt: ${item?.video_prompt || ''}`
      ).join('\n\n');
      const prompt = `Tulis ulang materi konten affiliate berikut menjadi TEPAT ${target} scene untuk video TikTok 9:16, masing-masing berdurasi 15 detik (Omni Flash 1.2).

${sourceText}

ATURAN WAJIB:
1. TEPAT ${target} scene, bernomor 1 sampai ${target}. Scene 1 = HOOK yang menghentikan scroll. Scene ${target} = CTA singkat. Sisanya = BODY (satu poin per scene).
2. voiceover: Bahasa Indonesia, MAKSIMAL 33 kata per scene (~15 detik bicara normal). Kalimat pendek, mengalir, anti overclaim ("membantu", "mendukung", bukan "menyembuhkan").
3. visual: deskripsi visual 1-2 kalimat Bahasa Indonesia.
4. video_prompt: prompt sinematik BAHASA INGGRIS satu paragraf, sebutkan kamera, gerakan kamera, lighting, durasi 15 detik; WAJIB diakhiri kalimat: 'A voiceover narrates in Indonesian (Bahasa Indonesia), warm and friendly tone.'
5. Tanpa diagnosis medis, tanpa janji kesembuhan, tanpa klaim kesehatan berlebihan.
Produk: ${affiliateProductDesc || 'produk kesehatan'}`;
      const systemInstruction = 'Kamu penulis skrip video kesehatan affiliate Indonesia. Output JSON sesuai skema. Voiceover HANYA Bahasa Indonesia; video_prompt Bahasa Inggris.';
      const schema = {
        type: Type.OBJECT,
        properties: {
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                role: { type: Type.STRING },
                voiceover: { type: Type.STRING },
                visual: { type: Type.STRING },
                video_prompt: { type: Type.STRING }
              },
              required: ["scene", "role", "voiceover", "visual", "video_prompt"]
            }
          }
        },
        required: ["scenes"]
      };
      const parsed = await callGeminiAPI(prompt, systemInstruction, schema, mediaData);
      const scenes = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
      if (!scenes.length) throw new Error('Gemini tidak mengembalikan scene. Coba lagi atau ganti materi.');
      setOmniScenes(scenes.slice(0, target).map(mapScene));
      setOmniScenesSource('topik');
      setOmniIdea((affiliateProductDesc || 'Konten affiliate').slice(0, 200));
      setOmniAspectRatio('9:16');
      setOmniBatchStatus('');
      setActiveTab('omni_flash');
    } catch (e) {
      handleApiError(e, 'Gagal menyesuaikan scene ke jumlah yang dipilih.');
    } finally {
      finishProgress();
      setLoadingBridge(false);
    }
  };

  const finishingUlangScenes = async (idxList: number[]) => {
    if (loadingOmniBatch || idxList.length === 0) return;
    const batchId = animasiBatchIdRef.current;
    if (!batchId || !authToken) { setAppError('Batch server tidak ditemukan — buat ulang batch dari awal.'); return; }
    setLoadingOmniBatch(true);
    setAppError('');
    try {
      for (const idx of idxList) {
        const res = await fetch(`/api/animasi/batches/${batchId}/finishing-ulang`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ idx }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || `Gagal finishing ulang scene ${idx + 1} (HTTP ${res.status})`);
      }
      pantauBatchServer(batchId);
    } catch (e: any) {
      setAppError(e?.message || 'Gagal finishing ulang watermark');
      setLoadingOmniBatch(false);
    }
  };

  const retryFailedScenes = async () => {
    if (loadingOmniBatch) return;
    const batchId = animasiBatchIdRef.current;
    if (!batchId || !authToken) {
      setAppError('Batch server tidak ditemukan — buat ulang batch dari awal.');
      return;
    }
    const failedIdx = omniBatch.map((b, i) => (b.status === 'error' ? i : -1)).filter((i) => i >= 0);
    if (failedIdx.length === 0) return;
    setLoadingOmniBatch(true);
    setAppError('');
    try {
      for (const idx of failedIdx) {
        const res = await fetch(`/api/animasi/batches/${batchId}/retry-scene`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ idx }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || `Gagal mengulang scene ${idx + 1} (HTTP ${res.status})`);
      }
      pantauBatchServer(batchId);
    } catch (e: any) {
      setAppError(e?.message || 'Gagal mengulang scene gagal');
      setLoadingOmniBatch(false);
    }
  };

  // Pilihan 3/4/6 scene = narasi + prompt video tiap scene. Sejak tombol video
  // beralih ke mode batch: menekan "Buat Video … Scene" menghasilkan 1 video
  // per scene (15 detik) lalu menggabungkannya otomatis jadi satu video N×15.
  const generateOmniScenes = async () => {
    if (!omniIdea.trim() || loadingScenes) return;
    setAppError('');
    if (aiServer.configured === false) {
      setAiSettingsOpen(true);
      setAppError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.');
      return;
    }
    setLoadingScenes(true);
    const mulai = Date.now();
    setOmniStatus('0 detik');
    const detak = setInterval(() => setOmniStatus(`${Math.round((Date.now() - mulai) / 1000)} detik`), 1000);
    try {
      const prompt = `Buat rencana ${omniSceneCount} scene untuk video kesehatan edukatif berdurasi 15 detik per scene.
Topik / ide: ${omniIdea.trim()}
Gaya visual: ${globalPromptStyle}
Teknik hook untuk scene 1: ${omniHookTechnique}
Rasio video target: ${omniAspectRatio}

ATURAN MUTLAK:
1. Tepat ${omniSceneCount} scene, bernomor 1 sampai ${omniSceneCount}.
2. Scene 1 = HOOK yang menghentikan scroll. Scene ${omniSceneCount} = CTA singkat. Scene di antaranya = BODY, satu poin penjelasan per scene.
3. Latar visual SELALU di dalam tubuh manusia (pembuluh darah, organ, jaringan) dengan karakter organ/sel lucu; bukan manusia asli dan tidak ada orang berbicara.
4. voiceover: SELALU Bahasa Indonesia (BUKAN Bahasa Inggris), 20-${MAKS_KATA_VOICEOVER} kata, maksimal 2 kalimat pendek — harus muat dibacakan dalam 15 detik dengan jeda natural.
5. visual: deskripsi visual scene dalam Bahasa Indonesia.
6. video_prompt: prompt sinematik BAHASA INGGRIS, satu paragraf, sebutkan kamera, gerakan kamera, lighting, dan durasi TEPAT 15 detik. JANGAN menulis instruksi voiceover — sistem akan menambahkannya otomatis dengan teks voiceover yang sama persis.
7. Tanpa diagnosis, janji kesembuhan, atau klaim kesehatan berlebihan.`;
      const systemInstruction = `Anda penulis skrip video kesehatan vertikal. Output JSON sesuai skema. Narasi HANYA Bahasa Indonesia, maksimal ${MAKS_KATA_VOICEOVER} kata per scene agar pas 15 detik. Prompt video Bahasa Inggris. JANGAN menulis instruksi voiceover di video_prompt — sistem yang menambahkannya.`;
      const schema = {
        type: Type.OBJECT,
        properties: {
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                role: { type: Type.STRING },
                voiceover: { type: Type.STRING },
                visual: { type: Type.STRING },
                video_prompt: { type: Type.STRING }
              },
              required: ["scene", "role", "voiceover", "visual", "video_prompt"]
            }
          }
        },
        required: ["scenes"]
      };
      const parsed = await callGeminiAPI(prompt, systemInstruction, schema);
      const scenes = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
      if (!scenes.length) throw new Error('Gemini tidak mengembalikan scene. Coba topik yang lebih spesifik.');
      setOmniScenes(scenes.slice(0, omniSceneCount).map((scene: any, index: number) => {
        const vo = potongVoiceoverOmni(String(scene?.voiceover || ''));
        return {
          scene: Number(scene?.scene) || index + 1,
          role: String(scene?.role || (index === 0 ? 'Hook' : index === omniSceneCount - 1 ? 'CTA' : 'Penjelasan')),
          voiceover: vo,
          visual: String(scene?.visual || ''),
          video_prompt: susunPromptVideoOmni(String(scene?.video_prompt || ''), vo)
        };
      }));
      setOmniScenesSource('topik');
    } catch (error: any) {
      handleApiError(error, 'Gagal membuat narasi dan prompt scene.');
    } finally {
      clearInterval(detak);
      setOmniStatus('');
      setLoadingScenes(false);
    }
  };

  // === Mode Narasi Bebas: tempel narasi apa pun → AI deteksi tema, pecah
  // jadi Hook → langkah-langkah proses/cerita → Penutup. System instruction
  // GENERIK (bukan kesehatan); aturan anti-overclaim medis hanya berlaku
  // bila tema yang terdeteksi memang kesehatan. Hasilnya memakai state &
  // pipeline yang sama dengan mode topik (omniScenes → video per scene via
  // ARKX Nxbot → gabung ffmpeg). Gaya animasi yang dipilih dijamin masuk ke
  // video_prompt tiap scene (ditambahkan bila Gemini lupa menyebutkannya).
  //
  // Gaya "Remotion Motion Graphics": aturan motion-design dari skill Remotion
  // (custom-skills/remotion-motion-graphics) diterjemahkan menjadi arahan
  // prompt untuk ARKX Nxbot — BUKAN render Remotion sungguhan. Remotion adalah
  // renderer berbasis kode (komposisi React frame-by-frame); membangun
  // pipeline render server-side-nya adalah pekerjaan besar yang terpisah.
  // Video di sini tetap di-generate lewat ARKX Nxbot; yang diambil dari skill
  // hanya aturan gerakannya. Hal yang butuh kode React (spring() sungguhan,
  // komponen, render frame) tidak bisa diterjemahkan ke prompt dan tidak
  // dipaksakan.
  const REMOTION_MOTION_DIRECTION = 'Motion graphics direction in the style of Remotion: springy eased entrances, never linear motion; every element enters with fade, rise and slight scale together; elements stagger in one by one a few frames apart; kinetic typography with word-by-word caption reveal synced to the narration; slow Ken Burns zoom and pan on any still image; layered depth over a soft background mesh; unified color grade plus subtle film grain and vignette on top; smooth pacing at 30 frames per second.';
  // Gaya "Sinematik Realistis": tampilan film live-action sinematik —
  // lighting dramatis, shallow depth of field, gerakan kamera halus seperti
  // film pendek. Beda dari "Dokumenter Sinematik" (dokumenter faktual /
  // observasional) dan dari "Realistic 3D" (render 3D realistis, bukan
  // live-action). Diteruskan ke prompt AI dan ditempel deterministik ke
  // video_prompt bila dipilih, mengikuti pola gaya Remotion di atas.
  const SINEMATIK_REALISTIS_DIRECTION = 'Live-action cinematic film look, not 3D animation and not documentary: real actors and real locations shot like a short film scene, dramatic cinematic lighting with motivated practicals and soft shadows, shallow depth of field with creamy bokeh, smooth slow dolly and gentle pan camera movement, filmic color grade with natural skin tones, subtle film grain on top; grounded, realistic, emotionally warm.';
  // ============================================================================
  const generateOmniScenesFromNarasi = async () => {
    const narasi = omniNarasi.trim();
    if (!narasi || loadingScenes) {
      if (!narasi) setAppError('Tempel narasi dulu — minimal beberapa kalimat tentang cerita atau proses yang mau dibuat videonya.');
      return;
    }
    setAppError('');
    if (aiServer.configured === false) {
      setAiSettingsOpen(true);
      setAppError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.');
      return;
    }
    setLoadingScenes(true);
    setOmniTema('');
    const mulai = Date.now();
    setOmniStatus('0 detik');
    const detak = setInterval(() => setOmniStatus(`${Math.round((Date.now() - mulai) / 1000)} detik`), 1000);
    try {
      const prompt = `Pecah narasi berikut menjadi TEPAT ${omniSceneCount} scene untuk video vertikal berdurasi 15 detik per scene.
Narasi (tema bebas — bisa proses, tutorial, cerita, edukasi, atau kesehatan):
${narasi}
Gaya animasi yang dipilih: ${globalPromptStyle}
${globalPromptStyle === 'Remotion Motion Graphics' ? `Arahan motion untuk gaya Remotion: ${REMOTION_MOTION_DIRECTION}` : ''}
${globalPromptStyle === 'Sinematik Realistis' ? `Arahan gaya untuk Sinematik Realistis: ${SINEMATIK_REALISTIS_DIRECTION}` : ''}
Teknik hook untuk scene 1: ${omniHookTechnique}
Rasio video target: ${omniAspectRatio}

ATURAN MUTLAK:
1. Tepat ${omniSceneCount} scene, bernomor 1 sampai ${omniSceneCount}.
2. Scene 1 = HOOK yang menghentikan scroll. Scene ${omniSceneCount} = PENUTUP singkat yang merangkum isi narasi. Scene di antaranya = LANGKAH-LANGKAH isi narasi, satu langkah per scene, berurutan sesuai alur narasi.
3. Deteksi tema narasi dan tulis di field tema (contoh: "Proses penyaringan air", "Pemulihan tubuh", "Dongeng Si Kancil"). Gaya bahasa, latar visual, dan karakter menyesuaikan tema yang terdeteksi — jangan dipaksa ke tema kesehatan.
4. voiceover: SELALU Bahasa Indonesia (BUKAN Bahasa Inggris), 20-${MAKS_KATA_VOICEOVER} kata, maksimal 2 kalimat pendek — harus muat dibacakan dalam 15 detik dengan jeda natural. Voiceover menceritakan isi narasi, bukan membaca ulang narasi kata per kata.
5. visual: deskripsi visual scene dalam Bahasa Indonesia, sesuai latar dan isi narasi.
6. video_prompt: prompt sinematik BAHASA INGGRIS, satu paragraf, WAJIB menyebut gaya animasi "${globalPromptStyle}", kamera, gerakan kamera, lighting, dan durasi TEPAT 15 detik. JANGAN menulis instruksi voiceover atau dialog — sistem menambahkan satu suara narator tetap yang sama untuk semua scene secara terpisah.
7. Aturan anti-overclaim medis (tanpa diagnosis, janji kesembuhan, atau klaim kesehatan berlebihan) HANYA berlaku bila tema yang terdeteksi adalah kesehatan. Untuk tema lain, ikuti fakta isi narasi dan jangan menambah klaim yang tidak ada di narasi.`;
      const systemInstruction = `Anda penulis skrip video vertikal serba tema. Output JSON sesuai skema. Deteksi tema narasi dan tulis di field tema. Narasi HANYA Bahasa Indonesia, maksimal ${MAKS_KATA_VOICEOVER} kata per scene agar pas 15 detik. Prompt video Bahasa Inggris dan WAJIB menyebut gaya animasi yang diminta. JANGAN menulis instruksi voiceover atau dialog di video_prompt — sistem menambahkan satu suara narator tetap secara terpisah.`;
      const schema = {
        type: Type.OBJECT,
        properties: {
          tema: { type: Type.STRING },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                role: { type: Type.STRING },
                voiceover: { type: Type.STRING },
                visual: { type: Type.STRING },
                video_prompt: { type: Type.STRING }
              },
              required: ["scene", "role", "voiceover", "visual", "video_prompt"]
            }
          }
        },
        required: ["scenes"]
      };
      const parsed = await callGeminiAPI(prompt, systemInstruction, schema);
      const scenes = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
      if (!scenes.length) throw new Error('Gemini tidak mengembalikan scene. Coba narasi yang lebih jelas atau lebih panjang.');
      // Jaminan: gaya animasi yang dipilih SELALU ada di video_prompt, walau
      // Gemini lupa menyebutkannya.
      const pastikanGaya = (teks: string) => {
        const bersih = String(teks || '').trim();
        if (!bersih) return `${globalPromptStyle} animation.`;
        return bersih.toLowerCase().includes(globalPromptStyle.toLowerCase())
          ? bersih
          : `${globalPromptStyle} animation. ${bersih}`;
      };
      setOmniTema(String((parsed as any)?.tema || '').trim());
      setOmniScenes(scenes.slice(0, omniSceneCount).map((scene: any, index: number) => {
        const vo = potongVoiceoverOmni(String(scene?.voiceover || ''));
        // Gaya Remotion: arahan motion-design selalu ditempel ke video_prompt,
        // walau Gemini sudah menyebutkannya sebagian — duplikasi dihindari
        // karena prompt AI juga menerima arahan yang sama.
        let vp = pastikanGaya(String(scene?.video_prompt || ''));
        if (globalPromptStyle === 'Remotion Motion Graphics' && !vp.includes('springy eased entrances')) {
          vp = `${vp}\n${REMOTION_MOTION_DIRECTION}`;
        }
        if (globalPromptStyle === 'Sinematik Realistis' && !vp.includes('shallow depth of field')) {
          vp = `${vp}\n${SINEMATIK_REALISTIS_DIRECTION}`;
        }
        return {
          scene: Number(scene?.scene) || index + 1,
          role: String(scene?.role || (index === 0 ? 'Hook' : index === omniSceneCount - 1 ? 'Penutup' : 'Langkah')),
          voiceover: vo,
          visual: String(scene?.visual || ''),
          // Video dibuat tanpa suara bawaan model; narator tetap ditambahkan
          // dari TTS yang sama untuk semua scene saat batch video berjalan.
          video_prompt: susunPromptVideoNarasiBebas(vp)
        };
      }));
      setOmniScenesSource('narasi');
    } catch (error: any) {
      handleApiError(error, 'Gagal membuat narasi dan prompt scene dari narasimu.');
    } finally {
      clearInterval(detak);
      setOmniStatus('');
      setLoadingScenes(false);
    }
  };

  // Mode Animation Generator: satu prompt → scene 15 detik per potongan
  // durasi (30/45/60 = 2/3/4 scene), narasi dalam bahasa voice-over yang
  // dipilih, prompt video selalu berpreset gaya terpilih.
  const generateOmniScenesAnimation = async () => {
    const validasi = validasiPromptAnimation(animPrompt);
    if (!validasi.ok) {
      setAppError('error' in validasi ? validasi.error : 'Prompt animasi tidak valid.');
      return;
    }
    if (loadingScenes) return;
    setAppError('');
    if (aiServer.configured === false) {
      setAiSettingsOpen(true);
      setAppError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.');
      return;
    }
    const jumlahScene = jumlahSceneAnimation(animDurasi);
    const gaya = gayaAnimation(animGaya);
    const bahasa = bahasaAnimation(animBahasa);
    setLoadingScenes(true);
    setOmniTema('');
    const mulai = Date.now();
    setOmniStatus('0 detik');
    const detak = setInterval(() => setOmniStatus(`${Math.round((Date.now() - mulai) / 1000)} detik`), 1000);
    try {
      const prompt = `Buat animasi berdurasi total ${animDurasi} detik dari prompt berikut, dipecah menjadi TEPAT ${jumlahScene} scene berurutan, masing-masing 15 detik.
Prompt animasi (scene, karakter, dan aksi):
${validasi.prompt}
Gaya animasi: ${gaya.label} — ${gaya.desc}

ATURAN MUTLAK:
1. Tepat ${jumlahScene} scene, bernomor 1 sampai ${jumlahScene}, membentuk satu cerita animasi yang berkesinambungan dengan karakter yang sama di semua scene.
2. voiceover: ${animVoiceOn ? `narasi dalam ${bahasa.namaNarasi}, 20-${MAKS_KATA_VOICEOVER} kata, maksimal 2 kalimat pendek — harus muat dibacakan dalam 15 detik dengan jeda natural` : 'kosongkan (string kosong), video tanpa narasi'}.
3. visual: deskripsi visual scene dalam Bahasa Indonesia.
4. video_prompt: prompt animasi BAHASA INGGRIS, satu paragraf, menyebut aksi karakter, kamera, gerakan kamera, lighting, dan durasi TEPAT 15 detik. JANGAN menulis instruksi voiceover atau dialog — suara ditangani sistem secara terpisah.`;
      const systemInstruction = `Anda penulis skrip animasi pendek. Output JSON sesuai skema. Narasi ${animVoiceOn ? `HANYA dalam ${bahasa.namaNarasi}, maksimal ${MAKS_KATA_VOICEOVER} kata per scene agar pas 15 detik` : 'dikosongkan'}. Prompt video Bahasa Inggris. JANGAN menulis instruksi voiceover atau dialog di video_prompt.`;
      const schema = {
        type: Type.OBJECT,
        properties: {
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                role: { type: Type.STRING },
                voiceover: { type: Type.STRING },
                visual: { type: Type.STRING },
                video_prompt: { type: Type.STRING }
              },
              required: ["scene", "role", "voiceover", "visual", "video_prompt"]
            }
          }
        },
        required: ["scenes"]
      };
      const parsed = await callGeminiAPI(prompt, systemInstruction, schema);
      const scenes = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
      if (!scenes.length) throw new Error('Gemini tidak mengembalikan scene. Coba prompt yang lebih jelas.');
      setOmniSceneCount(jumlahScene);
      setOmniScenes(scenes.slice(0, jumlahScene).map((scene: any, index: number) => ({
        scene: Number(scene?.scene) || index + 1,
        role: String(scene?.role || (index === 0 ? 'Pembuka' : index === jumlahScene - 1 ? 'Penutup' : 'Scene')),
        voiceover: animVoiceOn ? potongVoiceoverOmni(String(scene?.voiceover || '')) : '',
        visual: String(scene?.visual || ''),
        // Preset gaya selalu ditempel deterministik; suara bawaan model
        // dimatikan, narator tetap ditambahkan terpisah saat batch jalan.
        video_prompt: susunPromptVideoNarasiBebas(terapkanGayaAnimation(String(scene?.video_prompt || ''), animGaya)),
      })));
      setAnimGayaScene(animGaya);
      setOmniScenesSource('animasi');
    } catch (error: any) {
      handleApiError(error, 'Gagal menyusun scene Animation Generator dari promptmu.');
    } finally {
      clearInterval(detak);
      setOmniStatus('');
      setLoadingScenes(false);
    }
  };

  const generateAffiliateIdeas = async (isMore = false) => {
    if (!affiliateProductDesc && !affiliateProductPhoto) {
      setAppError("Silakan masukkan deskripsi produk atau upload foto produk.");
      return;
    }
    
    setLoadingAffiliateIdeas(true);
    startProgress();
    setAppError('');
    try {
      let mediaData;
      if (affiliateProductPhoto) {
        if (affiliateProductPhoto.size > 10 * 1024 * 1024) {
          throw new Error("Ukuran foto terlalu besar. Maksimal 10MB.");
        }
        const base64 = await fileToBase64(affiliateProductPhoto);
        mediaData = { mimeType: affiliateProductPhoto.type, data: base64 };
      }

      const prompt = affiliateProductPhoto && !affiliateProductDesc 
        ? `Analisa foto produk ini dan berikan 3 ide konten affiliate kreatif ${isMore ? 'yang berbeda dari sebelumnya ' : ''}untuk menjual produk ini. Output dalam Bahasa Indonesia. PENTING: Setting lokasi animasi HARUS SELALU berada DI DALAM TUBUH MANUSIA (misal: di dalam usus berdaging, pembuluh darah, lambung).`
        : `Generate 3 creative affiliate content ideas ${isMore ? 'that are different from previous ones ' : ''}for this product: ${affiliateProductDesc}. The goal is to sell the product at the end. Output in Indonesian. CRITICAL: The video setting MUST ALWAYS be INSIDE the human body (e.g., inside veins, stomach, organic tissues).`;
      
      const systemInstruction = "Expert affiliate marketing content creator. Provide creative ideas for 3D animation videos set strictly inside the human body. Output in Indonesian.";
      const schema = {
        type: Type.OBJECT,
        properties: {
          ideas: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING }
              },
              required: ["title", "description"]
            }
          }
        },
        required: ["ideas"]
      };

      const parsed = await callGeminiAPI(prompt, systemInstruction, schema, mediaData);
      if (parsed?.ideas) {
        if (isMore) {
          setAffiliateIdeas(prev => [...prev, ...parsed.ideas]);
        } else {
          setAffiliateIdeas(parsed.ideas);
        }
      }
    } catch (e) {
      handleApiError(e, "Gagal membuat ide affiliate.");
    } finally {
      finishProgress();
      setLoadingAffiliateIdeas(false);
    }
  };

  const generateAffiliateScript = async (idea: any) => {
    setLoadingAffiliateScript(true);
    startProgress();
    setAppError('');
    try {
      let mediaData;
      if (affiliateProductPhoto) {
        const base64 = await fileToBase64(affiliateProductPhoto);
        mediaData = { mimeType: affiliateProductPhoto.type, data: base64 };
      }

      const prompt = `Create a scene-by-scene script for this affiliate content idea: ${idea.title} - ${idea.description}. Product: ${affiliateProductDesc}. Include visual descriptions and voiceover. Refer to the attached product photo for visual accuracy. CRITICAL RULE: The visual descriptions MUST ALWAYS be set strictly INSIDE the human body (e.g., microscopic fleshy tunnels, veins, stomach).`;
      
      const overclaimInstruction = affiliateNoOverclaim ? `
      ATURAN ANTI-OVERCLAIM SANGAT KETAT (WAJIB DIPATUHI UNTUK TIKTOK/SOSMED):
      1. DILARANG KERAS menggunakan kata: "Menyembuhkan", "Mengobati", "Pasti sembuh", "100% ampuh", "Menghancurkan penyakit", "Solusi total".
      2. WAJIB MENGGUNAKAN DIKSI AMAN: "Membantu menjaga kesehatan", "Membantu memelihara daya tahan tubuh", "Membantu meredakan keluhan ringan", "Secara tradisional digunakan untuk...", "Mendukung kenyamanan tubuh".
      3. GUNAKAN FORMULA COPYWRITING INI PADA VOICEOVER: Masalah -> Edukasi -> Solusi Halus -> Disclaimer.
      4. Jangan pernah menjanjikan hasil pasti, berikan disclaimer bahwa "hasil bisa berbeda pada setiap orang" atau "diimbangi pola hidup sehat".
      5. Pendekatan narasi harus edukatif dan 'soft selling', BUKAN 'hard selling' medis.
      ` : "";
      
      const systemInstruction = `Anda adalah expert scriptwriter konten edukasi dan affiliate marketing dari Indonesia yang SANGAT PAHAM ATURAN TIKTOK. Tulis narasi voiceover menggunakan Bahasa Indonesia tulen dengan gaya penceritaan yang seru, natural, kekinian. Gaya bahasa dan kosakata Voice Over HARUS otomatis menyesuaikan dengan target audiens dan produk (misal: jika produk kewanitaan, gunakan gaya bahasa yang relevan, dsb).
      ATURAN MUTLAK: Visual di scene HARUS TETAP berlatar di dalam tubuh manusia dengan karakter pekerja biologi/organ, BUKAN visualisasi manusia asli. Maksimal 5 scenes.` + overclaimInstruction;
      
      const schema = {
        type: Type.OBJECT,
        properties: {
          script: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                visual: { type: Type.STRING },
                voiceover: { type: Type.STRING }
              },
              required: ["scene", "visual", "voiceover"]
            }
          }
        },
        required: ["script"]
      };

      const parsed = await callGeminiAPI(prompt, systemInstruction, schema, mediaData);
      if (parsed?.script) {
        setAffiliateScript(parsed.script);
      }
    } catch (e) {
      handleApiError(e, "Gagal membuat naskah affiliate.");
    } finally {
      finishProgress();
      setLoadingAffiliateScript(false);
    }
  };

  const generateAffiliatePrompts = async () => {
    if (affiliateScript.length === 0) return;
    setLoadingPrompts(true);
    startProgress();
    setAppError('');
    try {
      let mediaData;
      if (affiliateProductPhoto) {
        const base64 = await fileToBase64(affiliateProductPhoto);
        mediaData = { mimeType: affiliateProductPhoto.type, data: base64 };
      }

      const scriptText = affiliateScript.map(s => `Scene ${s.scene}:\nVisual: ${s.visual}\nVoiceover: ${s.voiceover}`).join('\n\n');
      const prompt = `Generate high-quality, visually stunning image prompts AND extremely minimal MOTION-ONLY video prompts in ENGLISH based on this script:\n${scriptText}. 
      Character & Art Style MUST BE: "${globalPromptStyle}".
      
      RULES:
      - The MAIN CHARACTER MUST BE a cute, anthropomorphic representation of the SPECIFIC HEALTH TOPIC or ORGAN being discussed (e.g., cute heart, cute stomach). 
      - Background Environment: STRICTLY INSIDE THE HUMAN BODY (e.g., fleshy intestines, blood vessels). Use macro photography style.
      
      Use the attached product photo as the primary visual reference.
      
      IMPORTANT: 
      1. Aspect ratio 9:16.
      2. If the scene involves the product, the character MUST be explicitly described as HOLDING the product in their hands. Set "holding_product" to true.
      3. For "video_prompt", write extremely minimal MOTION-ONLY prompts for AI Video generators (Luma/Kling). DO NOT describe appearance or background in the video_prompt, only camera movement and subject action (e.g., "The main character walks forward confidently. The camera slowly zooms in.").`;
      
      const systemInstruction = "Expert AI prompt engineer. Provide detailed image prompts AND concise video motion prompts in ENGLISH. Voiceover remains in Indonesian.";
      const schema = {
        type: Type.OBJECT,
        properties: {
          prompts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                duration_seconds: { type: Type.NUMBER },
                image_prompt: { type: Type.STRING },
                video_prompt: { type: Type.STRING },
                voiceover: { type: Type.STRING },
                holding_product: { type: Type.BOOLEAN }
              },
              required: ["scene", "duration_seconds", "image_prompt", "video_prompt", "voiceover", "holding_product"]
            }
          }
        },
        required: ["prompts"]
      };

      const parsed = await callGeminiAPI(prompt, systemInstruction, schema, mediaData);
      if (parsed?.prompts) {
        setPrompts(parsed.prompts);
        setActiveTab('prompts');
      }
    } catch (e) {
      handleApiError(e, "Gagal membuat prompts affiliate.");
    } finally {
      finishProgress();
      setLoadingPrompts(false);
    }
  };

  const generateAnalysis = async () => {
    if (!analysisVideo) return;
    setLoadingAnalysis(true);
    startProgress();
    setAppError('');
    try {
      const base64Data = await fileToBase64(analysisVideo);
      const mimeType = analysisVideo.type;

      const parsed = await callGeminiAPI(
        `Analisa video ini dan berikan detail untuk setiap scene. Berikan output berupa video prompt untuk AI generator, deskripsi background, dan teks/voiceover yang sesuai. PENTING: Deskripsikan background sebagai lingkungan biologi organik DI DALAM TUBUH MANUSIA (berdaging, pembuluh darah, dinding sel, dll). Untuk teks/voiceover, sesuaikan gaya bahasanya secara otomatis agar relevan dengan konteks video dan audiens targetnya. PENTING MUTLAK: Deskripsi background dan video prompt HARUS TETAP fokus pada lingkungan biologi organik di dalam tubuh manusia dan BUKAN memvisualisasikan wujud manusia.`,
        "Anda adalah pakar analisa konten video. Pecah video menjadi beberapa scene. Untuk setiap scene, berikan: video_prompt (instruksi detail untuk AI video generator), background_description (deskripsi latar belakang), dan text_content (teks atau voiceover). Output dalam Bahasa Indonesia.",
        {
          type: Type.OBJECT,
          properties: {
            scenes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  scene_number: { type: Type.NUMBER },
                  video_prompt: { type: Type.STRING },
                  background_description: { type: Type.STRING },
                  text_content: { type: Type.STRING }
                },
                required: ["scene_number", "video_prompt", "background_description", "text_content"]
              }
            }
          },
          required: ["scenes"]
        },
        { mimeType, data: base64Data }
      );

      if (parsed?.scenes) setAnalysisResult(parsed.scenes);
    } catch (e) {
      handleApiError(e, "Gagal menganalisa video. Pastikan ukuran file tidak terlalu besar.");
    } finally {
      finishProgress();
      setLoadingAnalysis(false);
    }
  };

  const steps = [
    { id: 'ideas', name: '1. Riset Ide Konten', icon: Lightbulb },
    { id: 'affiliate', name: '2. Animasi Affiliate', icon: ShoppingBag },
    { id: 'analyze', name: '3. Analisa Konten', icon: ScanSearch },
    { id: 'omni_flash', name: '4. Omni Flash AI', icon: Zap },
    { id: 'prompts', name: '5. Video Prompts', icon: ImageIcon },
  ];

  return (
    <>
    <div className="arkx-health min-h-screen bg-slate-50 text-slate-900 font-sans">
      <div className="arkx-header border-b border-slate-200 backdrop-blur-md">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <div className="flex min-h-[64px] flex-wrap items-center gap-2 py-2.5 sm:gap-3">
            <Link to="/dashboard" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition-all hover:border-slate-300 hover:bg-slate-50" title="Kembali ke menu Dashboard">
              <ArrowLeft className="h-4 w-4 text-indigo-500" /> <span className="hidden sm:inline">Dashboard</span>
            </Link>

            <div className="ml-1 flex items-center gap-2.5">
              <div aria-hidden="true" className="brand-globe" />
              <div className="leading-tight">
                <h1 className="text-sm font-extrabold tracking-tight text-slate-900">ARKX Animasi</h1>
                <div className="hidden text-[11px] font-medium text-slate-500 sm:block">Riset ide · animasi · prompt video</div>
              </div>
            </div>

            <span className="hidden items-center gap-1.5 rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-700 lg:inline-flex">
              <Sparkles className="h-3 w-3" /> Omni Flash 15 detik
            </span>

            <div className="ml-auto flex items-center gap-2">
              <button type="button" onClick={() => { loadAiStatus(); setAiSettingsOpen(true); }} className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-bold transition-all ${aiServer.configured ? 'border-emerald-300 bg-emerald-50 text-emerald-600' : 'border-amber-200 bg-amber-50 text-amber-700'}`} title={aiServer.configured ? 'Kunci Gemini server aktif — fitur generasi siap' : 'Kunci Gemini server belum diisi admin'}>
                <KeyRound className="h-4 w-4" />
                <span className="sm:hidden">API Key</span>
                <span className="hidden sm:inline">Kunci Server</span>
                <span className="hidden text-[10px] uppercase tracking-wider sm:inline">{aiServer.configured === null ? '…' : (aiServer.configured ? 'siap' : 'belum')}</span>
              </button>
              <button onClick={handleGlobalReset} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition-all hover:border-slate-300 hover:bg-slate-50" title="Mulai Ulang">
                <Sparkles className="h-4 w-4 text-indigo-500" /> <span className="hidden sm:inline">Mulai Ulang</span>
              </button>
            </div>
          </div>

          <nav className="arkx-tabs flex gap-1.5 overflow-x-auto px-0.5 pb-2.5" aria-label="Langkah kerja">
            {steps.map(step => {
              const aktif = activeTab === step.id;
              return (
                <button
                  key={step.id}
                  onClick={() => setActiveTab(step.id)}
                  aria-current={aktif ? 'page' : undefined}
                  className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition-all ${aktif ? 'border-indigo-400 bg-indigo-50 text-indigo-700 shadow-sm' : 'border-transparent text-slate-500 hover:border-slate-200 hover:bg-slate-50 hover:text-slate-800'}`}
                >
                  <step.icon className={`h-4 w-4 ${aktif ? 'text-indigo-600' : 'text-slate-400'}`} />{step.name}
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 py-6 pb-24 sm:px-6">
        {appError && (
          <div className="mb-6 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700 shadow-sm">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <p className="text-sm font-medium">{appError}</p>
          </div>
        )}

            {activeTab === 'ideas' && (
              <div className="space-y-6" data-feature="ideas">
                <div className="workspace-panel bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
                  <h2 className="text-2xl font-bold text-slate-900 mb-2">Riset Ide Konten</h2>
                  <p className="text-sm font-medium text-slate-500 mb-8">Masukkan topik kesehatan, AI akan membuatkan ide konten viral dengan narasi yang telah disesuaikan persona.</p>
                  
                  <div className="space-y-4">
                    <div className="grid sm:grid-cols-2 gap-4 mb-4">
                      <div>
                         <label className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Topik Spesifik</label>
                         <input aria-label="Topik Spesifik" type="text" value={ideaTopic} onChange={(e) => setIdeaTopic(e.target.value)} placeholder="Contoh: Manfaat air kelapa..." className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-medium placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all" onKeyDown={e => e.key === 'Enter' && generateIdeas(false)} />
                      </div>
                      <div>
                         <label className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Kategori</label>
                         <select aria-label="Kategori" value={ideaCategory} onChange={(e) => setIdeaCategory(e.target.value)} className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-medium focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all appearance-none cursor-pointer">
                           <option value="Anatomi Tubuh">Anatomi Tubuh</option>
                           <option value="Tips & Gaya Hidup">Tips & Gaya Hidup</option>
                           <option value="Herbal & Tanaman">Herbal & Tanaman</option>
                           <option value="Buah & Nutrisi">Buah & Nutrisi</option>
                           <option value="Kesehatan Mental">Kesehatan Mental</option>
                           <option value="Penyakit & Gejala">Penyakit & Gejala</option>
                           <option value="Obesitas & Turun Berat Badan">Obesitas & Turun Berat Badan</option>
                           <option value="Fitness & Olahraga">Fitness & Olahraga</option>
                           <option value="Ibu & Bayi">Ibu & Bayi</option>
                           <option value="Lansia">Lansia</option>
                           <option value="Kulit & Kecantikan">Kulit & Kecantikan</option>
                           <option value="Imunitas & Daya Tahan">Imunitas & Daya Tahan</option>
                           <option value="Pencernaan & Diet">Pencernaan & Diet</option>
                           <option value="Jantung & Gula Darah">Jantung & Gula Darah</option>
                           <option value="Tekanan Darah & Kolesterol">Tekanan Darah & Kolesterol</option>
                           <option value="Tidur & Stres">Tidur & Stres</option>
                           <option value="Mitos vs Fakta Kesehatan">Mitos vs Fakta Kesehatan</option>
                           <option value="Nutrisi & Diet Harian">Nutrisi & Diet Harian</option>
                         </select>
                      </div>
                    </div>
                    
                    <button onClick={() => generateIdeas(false)} disabled={loadingIdeas || !ideaTopic} className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-md shadow-indigo-600/20 active:scale-95">
                      {loadingIdeas ? <Loader2 className="w-5 h-5 animate-spin" /> : <Sparkles className="w-5 h-5" />} Generate Ide Konten SEO
                    </button>
                    <ProgressBar progress={progress} loading={loadingIdeas} />
                  </div>
                </div>

                {ideas.length > 0 && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between px-2">
                      <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider">Hasil Riset Ide</h3>
                      <button 
                        onClick={() => generateIdeas(true)}
                        disabled={loadingIdeas}
                        className="flex items-center gap-2 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-4 py-2 rounded-lg border border-indigo-200 transition-all disabled:opacity-50"
                      >
                        {loadingIdeas ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                        Generate Ide Lainnya
                      </button>
                    </div>
                    <div className="grid gap-5">
                      {ideas.map((idea, idx) => (
                        <div key={idx} className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm relative group anim-fade-in-up">
                          <button 
                            onClick={() => {
                              const updated = [...ideas];
                              updated.splice(idx, 1);
                              setIdeas(updated);
                            }}
                            className="absolute top-4 right-4 p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-lg opacity-0 group-hover:opacity-100 transition-all"
                            title="Hapus Ide"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                          
                          <div className="pr-10">
                            <h4 className="text-xl font-bold text-slate-900 mb-4 leading-tight">{idea.title}</h4>
                            
                            <div className="space-y-4 mb-6">
                              <div className="bg-indigo-50/50 border border-indigo-100 rounded-xl p-4">
                                <span className="text-[10px] font-bold text-indigo-600 uppercase tracking-widest block mb-1.5 flex items-center gap-1.5"><Zap className="w-3 h-3" /> Hook Pembuka</span>
                                <p className="text-sm text-slate-800 font-bold italic">"{idea.hook}"</p>
                              </div>
                              
                              <div className="grid sm:grid-cols-2 gap-4">
                                <div>
                                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-1.5">Deskripsi Visual Kasar</span>
                                  <p className="text-sm text-slate-600 leading-relaxed font-medium">{idea.visual_idea}</p>
                                </div>
                                <div>
                                  <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest block mb-1.5">Alasan Potensi Viral</span>
                                  <p className="text-sm text-slate-600 leading-relaxed font-medium">{idea.viral_reason}</p>
                                </div>
                              </div>
                            </div>
                            
                            <button 
                              onClick={() => { 
                                setOmniIdea(`Topik: ${idea.title}\nHook: ${idea.hook}\nVisual: ${idea.visual_idea}`); 
                                setActiveTab('omni_flash'); 
                              }} 
                              className="inline-flex items-center justify-center gap-2 text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 px-6 py-3 rounded-xl transition-all shadow-md shadow-slate-900/20 active:scale-95"
                            >
                              Gunakan Ide Ini ke Omni Flash <ArrowRight className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'omni_flash' && (
              <div className="space-y-6" data-feature="omni-flash-15s">
                <div className="workspace-panel bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
                    <div>
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-100 text-xs font-bold mb-4"><Zap className="w-4 h-4" /> GOOGLE OMNI FLASH</div>
                      <h2 className="text-2xl font-bold text-slate-900 mb-2">{omniMode === 'animasi' ? 'Animation Generator. Satu prompt jadi animasi.' : omniMode === 'narasi' ? 'Satu narasi. 3–6 scene. Skrip step by step.' : 'Satu ide. 3–6 scene. Narasi + prompt siap copy.'}</h2>
                      <p className="text-sm font-medium text-slate-500 leading-relaxed">{omniMode === 'animasi' ? 'Ceritakan scene, karakter, dan aksinya dalam satu prompt. Pilih gaya, durasi, bahasa voice-over, dan subtitle — AI menyusun scene-nya, lalu video dibuat per scene dan digabung otomatis.' : omniMode === 'narasi' ? 'Tempel narasi apa pun — proses, cerita, tutorial, edukasi. AI mendeteksi temanya otomatis, memecahnya jadi Hook → langkah-langkah → penutup, lalu buatkan narasi dan prompt video tiap scene.' : 'Pilih jumlah scene, lalu dapatkan narasi dan prompt video tiap scene. Copy hasilnya, buka ARKX Studio, dan generate videonya di sana memakai ARKX Nxbot.'}</p>
                    </div>
                    <div className="shrink-0 rounded-xl bg-indigo-50 border border-indigo-100 px-5 py-3 text-center">
                      <div className="text-3xl font-extrabold text-indigo-700">{omniMode === 'animasi' ? animDurasi : 15}<span className="text-sm ml-1">detik</span></div>
                      <div className="text-xs font-semibold text-indigo-500 mt-1">{omniMode === 'animasi' ? `total · ${jumlahSceneAnimation(animDurasi)} scene` : `per scene · ${omniSceneCount} scene`}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 mb-6" role="radiogroup" aria-label="Mode pembuatan scene">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={omniMode === 'topik'}
                      onClick={() => setOmniMode('topik')}
                      disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch}
                      className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${omniMode === 'topik' ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}
                    >
                      <span className="block text-sm font-extrabold leading-none">Dari Topik</span>
                      <span className={`mt-1 block text-[11px] font-bold ${omniMode === 'topik' ? 'text-indigo-500' : 'text-slate-400'}`}>Tema kesehatan · pilih kategori</span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={omniMode === 'narasi'}
                      onClick={() => setOmniMode('narasi')}
                      disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch}
                      className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${omniMode === 'narasi' ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}
                    >
                      <span className="block text-sm font-extrabold leading-none">Narasi Bebas</span>
                      <span className={`mt-1 block text-[11px] font-bold ${omniMode === 'narasi' ? 'text-indigo-500' : 'text-slate-400'}`}>Tema apa pun · tempel narasi</span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={omniMode === 'animasi'}
                      onClick={() => setOmniMode('animasi')}
                      disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch}
                      className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${omniMode === 'animasi' ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}
                    >
                      <span className="block text-sm font-extrabold leading-none">Animation Generator</span>
                      <span className={`mt-1 block text-[11px] font-bold ${omniMode === 'animasi' ? 'text-indigo-500' : 'text-slate-400'}`}>Satu prompt · 5 gaya · 30–60 detik</span>
                    </button>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 mb-6 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600">
                    <span><strong className="text-slate-800">Model:</strong> <code>ARKX Nxbot · Omni Flash 1.2</code></span>
                    <span><strong className="text-slate-800">API:</strong> Relay ARKX Nxbot (t2v)</span>
                    <span><strong className="text-slate-800">Output:</strong> MP4 · 720p · audio native</span>
                  </div>

                  {omniMode === 'animasi' ? (
                    <div className="mb-6" data-feature="animation-generator">
                      <label htmlFor="anim-prompt" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Animation Prompt</label>
                      <textarea id="anim-prompt" value={animPrompt} onChange={e => setAnimPrompt(e.target.value)} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} maxLength={MAKS_PROMPT_ANIMATION} placeholder="Describe your animation... e.g. A voxel explorer crosses a floating island and finds a glowing crystal city" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-medium placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 resize-y min-h-[110px]" />
                      <div className="flex items-start justify-between gap-3 mt-1.5">
                        <p className="text-[11px] text-slate-400 leading-relaxed">Scene, characters and action — karakter dideskripsikan lewat prompt, tanpa upload gambar.</p>
                        <span className="shrink-0 text-[11px] font-bold text-slate-400">{animPrompt.length}/{MAKS_PROMPT_ANIMATION}</span>
                      </div>

                      <span className="block text-xs font-bold text-slate-500 mt-5 mb-2 uppercase tracking-wider">Style · voxel 3D by default</span>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" role="radiogroup" aria-label="Gaya Animation Generator">
                        {GAYA_ANIMATION.map(gaya => (
                          <button key={gaya.id} type="button" role="radio" aria-checked={animGaya === gaya.id} onClick={() => setAnimGaya(gaya.id)} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${animGaya === gaya.id ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}>
                            <span className="block text-sm font-extrabold leading-none">{gaya.label}</span>
                            <span className={`mt-1 block text-[11px] font-bold ${animGaya === gaya.id ? 'text-indigo-500' : 'text-slate-400'}`}>{gaya.desc}</span>
                          </button>
                        ))}
                      </div>

                      <span className="block text-xs font-bold text-slate-500 mt-5 mb-2 uppercase tracking-wider">Duration</span>
                      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Durasi Animation Generator">
                        {DURASI_ANIMATION.map(durasi => (
                          <button key={durasi} type="button" role="radio" aria-checked={animDurasi === durasi} onClick={() => setAnimDurasi(durasi)} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${animDurasi === durasi ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}>
                            <span className="block text-lg font-extrabold leading-none">{durasi}s</span>
                            <span className={`mt-1 block text-[11px] font-bold ${animDurasi === durasi ? 'text-indigo-500' : 'text-slate-400'}`}>{jumlahSceneAnimation(durasi)} scene · estimasi Rp{estimasiBiayaAnimation(durasi, NEXABOT_PRICE_FALLBACK).total.toLocaleString('id-ID')}</span>
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">Estimasi dari harga per scene ARKX Nxbot saat ini; saldo dipotong per scene dan scene gagal direfund otomatis. Paket Unlimited/admin gratis.</p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-5">
                        <div>
                          <label htmlFor="anim-bahasa" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Voice-over Language</label>
                          <select id="anim-bahasa" value={animBahasa} onChange={e => setAnimBahasa(e.target.value)} disabled={!animVoiceOn || loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-bold focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 cursor-pointer disabled:opacity-50">
                            {BAHASA_ANIMATION.map(bahasa => (
                              <option key={bahasa.id} value={bahasa.id}>{bahasa.label}</option>
                            ))}
                          </select>
                          <label className="mt-3 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 cursor-pointer">
                            <input type="checkbox" checked={animVoiceOn} onChange={e => setAnimVoiceOn(e.target.checked)} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                            <span>
                              <span className="block text-sm font-bold text-slate-800">Voice-over</span>
                              <span className="block text-[11px] text-slate-500 leading-relaxed mt-0.5">Natural TTS voice-over — the voice matches the chosen language.</span>
                            </span>
                          </label>
                        </div>
                        <div>
                          <span className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Subtitles · synced to the voice</span>
                          <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label="Gaya subtitle Animation Generator">
                            {SUBTITLE_ANIMATION.map(sub => (
                              <button key={sub.id} type="button" role="radio" aria-checked={animSubtitle === sub.id} onClick={() => setAnimSubtitle(sub.id)} disabled={!animVoiceOn || loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} className={`rounded-xl border px-2 py-3 text-center transition-all disabled:opacity-50 ${animSubtitle === sub.id ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}>
                                <span className="block text-xs font-extrabold leading-none">{sub.label}</span>
                              </button>
                            ))}
                          </div>
                          <label className="mt-3 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 cursor-pointer">
                            <input type="checkbox" checked={animMusikOn} onChange={e => setAnimMusikOn(e.target.checked)} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                            <span>
                              <span className="block text-sm font-bold text-slate-800">Background music</span>
                              <span className="block text-[11px] text-slate-500 leading-relaxed mt-0.5">Dicampur pelan di bawah narator. Upload file musikmu di bawah; tanpa file, video memakai audio ambient bawaan model.</span>
                            </span>
                          </label>
                          {animMusikOn && (
                            omniMusik ? (
                              <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                                <p className="min-w-0 flex-1 truncate text-sm font-bold text-slate-800">{omniMusik.name}</p>
                                <button type="button" onClick={() => pilihOmniMusik(null)} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Hapus</button>
                              </div>
                            ) : (
                              <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 hover:border-indigo-300">
                                <Upload className="h-5 w-5 shrink-0 text-slate-400" />
                                <span className="text-sm font-bold text-slate-800">Upload musik latar (opsional)</span>
                                <input type="file" accept="audio/*" className="hidden" disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch} onChange={e => pilihOmniMusik(e.target.files?.[0] || null)} />
                              </label>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                  <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mb-6">
                    <div>
                      <label htmlFor="omni-style" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Gaya Animasi</label>
                      <select id="omni-style" value={globalPromptStyle} onChange={e => setGlobalPromptStyle(e.target.value)} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-bold focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 cursor-pointer">
                        <option value="Microscopic 3D Pixar-style">Microscopic 3D Pixar-style</option>
                        <option value="TikSehat">TikSehat</option>
                        <option value="Sehat30Hari">Sehat30Hari</option>
                        <option value="SiKawanSehat">SiKawanSehat</option>
                         <option value="BodyTalk">BodyTalk</option>
                         <option value="Pixar 3D Cartoon">Pixar 3D Cartoon</option>
                         <option value="Claymorphism 3D">Claymorphism 3D</option>
                         <option value="2D Flat Illustration">2D Flat Illustration</option>
                         <option value="Whiteboard Animation">Whiteboard Animation</option>
                         <option value="Watercolor Storybook">Watercolor Storybook</option>
                         <option value="Isometric 3D">Isometric 3D</option>
                         <option value="Comic Book Bold">Comic Book Bold</option>
                         <option value="Anime Style">Anime Style</option>
                         <option value="Realistic 3D">Realistic 3D</option>
                         <option value="Dongeng 2D Storybook">Dongeng 2D Storybook · cerita &amp; dongeng</option>
                         <option value="Motion Graphics Promo">Motion Graphics Promo · iklan &amp; promosi energik</option>
                         <option value="Dokumenter Sinematik">Dokumenter Sinematik · realistis &amp; faktual</option>
                         <option value="Sinematik Realistis">Sinematik Realistis · live-action film, lighting dramatis &amp; depth of field</option>
                         <option value="Stop-Motion Clay">Stop-Motion Clay · gerak boneka tanah liat</option>
                         <option value="Remotion Motion Graphics">Remotion Motion Graphics · motion design sinematik</option>
                      </select>
                      <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">Gaya ini diteruskan ke prompt video tiap scene — pilih yang paling cocok dengan ceritamu.</p>
                    </div>
                    <div>
                      <label htmlFor="omni-aspect" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Format Video</label>
                      <select id="omni-aspect" value={omniAspectRatio} onChange={e => setOmniAspectRatio(e.target.value as '9:16' | '16:9')} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-bold focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 cursor-pointer">
                        <option value="9:16">Vertikal 9:16 · Reels / Shorts</option>
                        <option value="16:9">Landscape 16:9 · YouTube</option>
                      </select>
                    </div>
                  </div>

                  <div className="mb-6">
                    <label htmlFor="omni-hook" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Hook Technique</label>
                    <select id="omni-hook" value={omniHookTechnique} onChange={e => setOmniHookTechnique(e.target.value)} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-bold focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 cursor-pointer">
                      <option value="Curiosity Gap">Curiosity Gap</option>
                      <option value="Shock">Shock</option>
                      <option value="Fear">Fear</option>
                      <option value="Surprise">Surprise</option>
                      <option value="Mistake">Mistake</option>
                    </select>
                  </div>

                  {omniMode === 'narasi' ? (
                    <div className="mb-5">
                      <label htmlFor="omni-narasi" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Tempel Narasi / Cerita / Proses</label>
                      <textarea id="omni-narasi" value={omniNarasi} onChange={e => setOmniNarasi(e.target.value)} disabled={loadingOmni || loadingOmniBatch || mergingBatch} maxLength={MAKS_NARASI_BEBAS} placeholder="Contoh: Air kotor dari sungai disaring berlapis-lapis — pertama lewat pasir, lalu arang aktif, terakhir disinari UV — sampai akhirnya jernih dan aman diminum…" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-medium placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 resize-y min-h-[140px]" />
                      <div className="flex items-start justify-between gap-3 mt-1.5">
                        <p className="text-[11px] text-slate-400 leading-relaxed">AI mendeteksi temanya otomatis dan memecahnya jadi Hook → langkah-langkah → penutup. Tema apa pun bisa — proses, tutorial, cerita, edukasi, bukan cuma kesehatan.</p>
                        <span className="shrink-0 text-[11px] font-bold text-slate-400">{omniNarasi.length}/{MAKS_NARASI_BEBAS} karakter</span>
                      </div>
                      <div className="mt-4">
                        <label htmlFor="omni-narasi-voice" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Suara Narator Tetap</label>
                        <select
                          id="omni-narasi-voice"
                          value={omniNarasiVoice}
                          onChange={e => pilihOmniNarasiVoice(e.target.value as NarasiVoiceId)}
                          disabled={loadingOmni || loadingOmniBatch || mergingBatch}
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-bold focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 cursor-pointer"
                        >
                          {NARASI_VOICE_OPTIONS.map(option => (
                            <option key={option.id} value={option.id}>{option.label} · natural</option>
                          ))}
                        </select>
                        <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">Satu suara natural ini dipakai untuk semua scene. Audio bawaan tiap video diganti agar tipe suaranya tidak berubah-ubah.</p>
                        <div className="mt-3 flex flex-wrap items-center gap-3">
                          <button type="button" onClick={dengarPreviewVoice} disabled={loadingPreviewVoice || loadingOmni || loadingOmniBatch || mergingBatch} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">
                            {loadingPreviewVoice ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlayCircle className="w-4 h-4" />}
                            {loadingPreviewVoice ? 'Membuat contoh suara…' : `Dengar contoh suara ${omniNarasiVoice}`}
                          </button>
                          {previewVoiceUrl ? <audio key={previewVoiceUrl} src={previewVoiceUrl} controls autoPlay className="h-10 max-w-full" /> : null}
                        </div>
                        <label className="mt-4 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 cursor-pointer">
                          <input type="checkbox" checked={omniSubtitle} onChange={e => pilihOmniSubtitle(e.target.checked)} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                          <span>
                            <span className="block text-sm font-bold text-slate-800">Subtitle otomatis</span>
                            <span className="block text-[11px] text-slate-500 leading-relaxed mt-0.5">Teks voice-over tiap scene dibakar ke video dan tampil bergantian mengikuti narasi. Matikan bila ingin video bersih tanpa teks.</span>
                          </span>
                        </label>
                        <div className="mt-4">
                          <span className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Foto Karakter Konsisten (opsional)</span>
                          {omniKarakterFoto ? (
                            <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                              <img src={omniKarakterPreview} alt="Foto karakter referensi" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-bold text-slate-800">{omniKarakterFoto.name}</p>
                                <p className="text-[11px] text-slate-500 leading-relaxed">Karakter ini dipakai sama di semua scene (wajah, rambut, pakaian).</p>
                              </div>
                              <button type="button" onClick={() => pilihOmniKarakterFoto(null)} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Hapus</button>
                            </div>
                          ) : (
                            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 hover:border-indigo-300">
                              <Upload className="h-5 w-5 shrink-0 text-slate-400" />
                              <span>
                                <span className="block text-sm font-bold text-slate-800">Upload foto karakter</span>
                                <span className="block text-[11px] text-slate-500 leading-relaxed">Satu foto wajah/karakter jelas. Semua scene memakai karakter yang sama. Tanpa foto, karakter dibuat bebas oleh AI.</span>
                              </span>
                              <input type="file" accept="image/*" className="hidden" disabled={loadingOmni || loadingOmniBatch || mergingBatch} onChange={e => pilihOmniKarakterFoto(e.target.files?.[0] || null)} />
                            </label>
                          )}
                        </div>
                        <div className="mt-4">
                          <span className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Musik Latar (opsional)</span>
                          {omniMusik ? (
                            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                              <div className="flex items-center gap-3">
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-bold text-slate-800">{omniMusik.name}</p>
                                  <p className="text-[11px] text-slate-500 leading-relaxed">Dicampur pelan di bawah narator tiap scene, fade in/out otomatis.</p>
                                </div>
                                <button type="button" onClick={() => pilihOmniMusik(null)} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Hapus</button>
                              </div>
                              <label className="mt-3 flex items-center gap-3 text-xs font-bold text-slate-600">
                                Volume musik {omniMusikVolume}%
                                <input type="range" min={5} max={40} step={1} value={omniMusikVolume} onChange={e => setOmniMusikVolume(Number(e.target.value))} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="flex-1 accent-indigo-600" />
                              </label>
                            </div>
                          ) : (
                            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 hover:border-indigo-300">
                              <Upload className="h-5 w-5 shrink-0 text-slate-400" />
                              <span>
                                <span className="block text-sm font-bold text-slate-800">Upload musik latar</span>
                                <span className="block text-[11px] text-slate-500 leading-relaxed">File audio milikmu (mp3/wav, maks 20MB). Musik di-loop dan dicampur pelan di bawah suara narator.</span>
                              </span>
                              <input type="file" accept="audio/*" className="hidden" disabled={loadingOmni || loadingOmniBatch || mergingBatch} onChange={e => pilihOmniMusik(e.target.files?.[0] || null)} />
                            </label>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mb-5">
                      <label htmlFor="omni-idea" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Topik / Ide Utama</label>
                      <textarea id="omni-idea" value={omniIdea} onChange={e => setOmniIdea(e.target.value)} disabled={loadingOmni || loadingOmniBatch || mergingBatch} maxLength={3000} placeholder="Contoh: Sel darah merah lucu menjelaskan kenapa tubuh butuh cukup air, dengan visual mikroskopis di dalam pembuluh darah…" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-medium placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 resize-y min-h-[100px]" />
                    </div>
                  )}

                  <div className="mb-6">
                    <span className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Jumlah Scene (narasi + prompt)</span>
                    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Jumlah scene video">
                      {[3, 4, 6].map(jumlah => {
                        const dipilih = omniSceneCount === jumlah;
                        return (
                          <button
                            key={jumlah}
                            type="button"
                            role="radio"
                            aria-checked={dipilih}
                            onClick={() => setOmniSceneCount(jumlah)}
                            disabled={loadingOmni || loadingOmniBatch || mergingBatch}
                            className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${dipilih ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}
                          >
                            <span className="block text-lg font-extrabold leading-none">{jumlah} Scene</span>
                            <span className={`mt-1 block text-[11px] font-bold ${dipilih ? 'text-indigo-500' : 'text-slate-400'}`}>{jumlah * 15} detik total</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-slate-500 mt-2 leading-relaxed">Pilihan ini menentukan jumlah narasi dan prompt — dan juga jumlah video bila kamu menekan tombol buat video setelah narasi jadi: {omniSceneCount} scene = {omniSceneCount} narasi + {omniSceneCount} prompt, masing-masing untuk klip 15 detik yang digabung otomatis jadi {omniSceneCount * 15} detik.</p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 mb-6" aria-label="Alur tiap scene 15 detik">
                    <div className="rounded-xl border border-rose-100 bg-rose-50 p-3"><p className="text-xs font-bold text-rose-600">0–4 detik</p><p className="text-sm font-bold text-slate-800 mt-1">Hook</p></div>
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50 p-3"><p className="text-xs font-bold text-indigo-600">4–11 detik</p><p className="text-sm font-bold text-slate-800 mt-1">{omniMode === 'narasi' ? 'Langkah-langkah' : 'Penjelasan'}</p></div>
                    <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3"><p className="text-xs font-bold text-emerald-700">11–15 detik</p><p className="text-sm font-bold text-slate-800 mt-1">{omniMode === 'narasi' ? 'Penutup' : 'CTA'}</p></div>
                  </div>

                  </>
                  )}

                  <button onClick={omniMode === 'animasi' ? generateOmniScenesAnimation : omniMode === 'narasi' ? generateOmniScenesFromNarasi : generateOmniScenes} disabled={loadingScenes || loadingOmni || (omniMode === 'animasi' ? !animPrompt.trim() : omniMode === 'narasi' ? !omniNarasi.trim() : !omniIdea.trim())} className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-md shadow-indigo-600/20 active:scale-95">
                    {loadingScenes ? <Loader2 className="w-5 h-5 animate-spin" /> : <List className="w-5 h-5" />}
                    {loadingScenes ? `Menyusun ${omniMode === 'animasi' ? jumlahSceneAnimation(animDurasi) : omniSceneCount} scene…` : omniMode === 'animasi' ? `Buat Scene Animation Generator · ${animDurasi} Detik` : `Buat Narasi & Prompt ${omniSceneCount} Scene`}
                  </button>
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <label htmlFor="omni-batch-model" className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Model Batch</label>
                    <select id="omni-batch-model" value={omniBatchModel} onChange={e => setOmniBatchModel(e.target.value as 'omni_flash' | 'omni_lama')} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-100">
                      <option value="omni_flash">Omni Flash 1.2 (15 dtk)</option>
                      <option value="omni_lama">Omni Lama 10s</option>
                    </select>
                  </div>
                  <button onClick={omniScenes.length > 0 ? generateOmniBatch : generateOmniFlash} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch || (omniScenes.length > 0 ? false : omniMode === 'narasi' || omniMode === 'animasi' ? true : !omniIdea.trim())} className="w-full mt-3 py-3 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 font-bold rounded-xl flex items-center justify-center gap-2 transition-all">
                    {loadingOmniBatch || loadingOmni ? <Loader2 className="w-5 h-5 animate-spin" /> : <Video className="w-5 h-5" />}
                    {loadingOmniBatch ? 'Membuat video per scene…' : loadingOmni ? 'Membuat video di Google…' : omniScenes.length > 0 ? `Buat Video ${omniScenes.length} Scene · ${omniScenes.length * 15} Detik — Gabung Otomatis` : omniMode === 'animasi' ? 'Buat Scene Animation Generator dulu untuk membuat video' : omniMode === 'narasi' ? 'Buat Narasi & Prompt dulu untuk membuat video' : 'Buat Video Omni Flash · 15 Detik'}
                  </button>
                  {omniMode === 'topik' && omniScenes.length > 0 && (
                    <button onClick={generateOmniFlash} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch || !omniIdea.trim()} className="w-full mt-2 py-2 text-[11px] text-slate-500 hover:text-indigo-600 disabled:opacity-50 font-bold rounded-xl transition-colors">
                      Atau buat 1 video dari ide saja (15 detik · Rp 150)
                    </button>
                  )}
                  {aiCallInfo && (
                    <div role="status" aria-live="polite" className={`mt-3 rounded-xl border px-3 py-2 text-xs leading-relaxed ${aiCallInfo.status === 'ok' ? 'border-emerald-100 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
                      {aiCallInfo.status === 'ok' ? (
                        <>Model Gemini: <strong>{aiCallInfo.model}</strong> · selesai dalam <strong>{(aiCallInfo.ms / 1000).toFixed(1)} detik</strong>{aiCallInfo.dicoba.length > 1 ? <> · cadangan dipakai: {aiCallInfo.dicoba.join(' → ')}</> : null}</>
                      ) : (
                        <>Gagal. Model dicoba: <strong>{aiCallInfo.dicoba.join(' → ')}</strong>. Pesan asli: <span className="font-mono break-words">{aiCallInfo.pesan || 'tidak ada pesan'}</span></>
                      )}
                    </div>
                  )}
                  {loadingOmni && <div role="status" aria-live="polite" className="mt-4 bg-indigo-50 border border-indigo-100 rounded-xl p-4 text-sm text-indigo-800"><p className="font-bold flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{omniStatus}</p><p className="text-xs mt-2 leading-relaxed">Biarkan tab terbuka. Generasi bisa memerlukan beberapa menit; 15 detik adalah durasi hasil video. Tidak ada retry generasi otomatis.</p></div>}
                  {(loadingOmniBatch || mergingBatch) && <div role="status" aria-live="polite" className="mt-4 bg-indigo-50 border border-indigo-100 rounded-xl p-4 text-sm text-indigo-800"><p className="font-bold flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{omniBatchStatus || 'Memproses…'}</p><p className="text-xs mt-2 leading-relaxed">Batch berjalan di server — tab boleh ditutup, progres tersimpan dan bisa disambung lagi setelah reload. Tiap scene dipotong sendiri; yang gagal otomatis direfund.</p>{animasiBatchIdRef.current && <button type="button" onClick={() => void hentikanBatchServer()} className="mt-2 inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold text-rose-700 hover:bg-rose-50">Berhenti</button>}</div>}
                  <div className="mt-4 text-xs text-slate-500 leading-relaxed space-y-2">
                    <p>Video dibuat lewat <strong>relay ARKX Nxbot</strong> dengan kunci server; biayanya dipotong dari saldo ARKX Nxbot Anda per video (gratis bila paket Unlimited / admin). Jika narasi scene sudah dibuat, tombol utama otomatis membuat 1 video per scene berurutan lalu menggabungkannya jadi satu video (N × 15 detik) via ffmpeg — gagal di satu scene tidak menggagalkan scene lain; saldo scene gagal dikembalikan otomatis. API key Gemini tidak perlu diisi — narasi &amp; prompt scene disusun lewat <button onClick={() => { loadAiStatus(); setAiSettingsOpen(true); }} className="text-indigo-600 font-bold hover:text-indigo-800">relay server</button> dengan kunci milik admin (kuota harian per member).</p>
                    <p>Setiap pembuatan video meminta konfirmasi dan memotong saldo satu kali; bila gagal, saldo dikembalikan otomatis. Hasil disimpan permanen di server. <a href="https://nexabot.id/api-docs" target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-bold hover:text-indigo-800">Dokumentasi ARKX Nxbot ↗</a></p>
                  </div>
                </div>

                {loadingScenes && <div role="status" aria-live="polite" className="bg-indigo-50 border border-indigo-100 rounded-xl p-4 text-sm text-indigo-800"><p className="font-bold flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />`Menyusun narasi dan prompt ${omniSceneCount} scene…` <span className="font-semibold text-indigo-600">{omniStatus}</span></p><p className="text-xs mt-2 leading-relaxed">'Hanya narasi dan prompt yang dibuat di sini; setelah jadi, tekan tombol video di atas — setiap scene dibuat jadi 1 video (15 detik, ARKX Nxbot) lalu digabung otomatis jadi satu video (N × 15 detik) via ffmpeg.'</p></div>}

                {omniScenes.length > 0 && <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm anim-fade-in-up" aria-label="Narasi dan prompt per scene">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2"><Check className="w-5 h-5 text-emerald-600" /> {omniScenes.length} scene siap dicopy</h3>
                      <p className="text-xs text-slate-500 mt-1">{omniScenesSource === 'narasi' ? 'Prompt video sengaja tanpa suara bawaan model; suara narator tetap ditambahkan otomatis saat video dibuat dari halaman ini.' : 'Copy narasi & prompt, lalu generate videonya di ARKX Studio dengan ARKX Nxbot.'}</p>
                      <p className="text-xs text-slate-500 mt-1">Gaya animasi: <strong className="text-slate-800">{labelGayaTampil(omniScenesSource, animGayaScene, globalPromptStyle)}</strong>{omniScenesSource === 'narasi' && omniTema ? <> · Tema terdeteksi: <strong className="text-slate-800">{omniTema}</strong></> : null}{omniScenesSource === 'narasi' ? <> · Suara narator tetap: <strong className="text-slate-800">{omniNarasiVoice} · natural</strong></> : null}</p>
                    </div>
                    <CopyButton
                      text={omniScenes.map(s2 => `Scene ${s2.scene} (${s2.role} · 15 detik)\nNarasi: ${s2.voiceover}\nVisual: ${s2.visual}\nVideo Prompt: ${s2.video_prompt}`).join('\n\n---\n\n')}
                      label="Copy Semua Scene"
                      className="inline-flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2.5 rounded-xl text-xs font-bold transition-colors shadow-sm"
                    />
                  </div>
                  <div className="grid gap-4">
                    {omniScenes.map(scene => (
                      <div key={scene.scene} className="rounded-2xl border border-slate-200 overflow-hidden">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 bg-slate-50 border-b border-slate-200">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">Scene {scene.scene}</span>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 bg-indigo-50 border border-indigo-100 rounded px-2 py-0.5">{scene.role}</span>
                            
                            <span className="text-xs text-slate-500">15 detik</span>
                          </div>
                          <CopyButton
                            text={`Scene ${scene.scene} (${scene.role} · 15 detik)\nNarasi: ${scene.voiceover}\nVisual: ${scene.visual}\nVideo Prompt: ${scene.video_prompt}`}
                            label={`Copy Scene ${scene.scene}`}
                            className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl"
                          />
                        </div>
                        <div className="p-4 grid gap-3">
                          <div>
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-1">Narasi / Voiceover</span>
                            <p className="text-sm text-slate-800 leading-relaxed">{scene.voiceover}</p>
                          </div>
                          <div>
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-1">Visual</span>
                            <p className="text-xs text-slate-600 leading-relaxed">{scene.visual}</p>
                          </div>
                          <div>
                            <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest block mb-1">Prompt Video (EN)</span>
                            <p className="text-xs text-emerald-700 font-mono bg-emerald-50 p-3 rounded-xl border border-emerald-100 leading-relaxed">{scene.video_prompt}</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>}
                {omniBatch.length > 0 && <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm anim-fade-in-up" aria-label="Video per scene dan hasil gabungan">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2"><Video className="w-5 h-5 text-indigo-600" /> Video {omniBatch.length} scene → 1 video</h3>
                      <p className="text-xs text-slate-500 mt-1">{omniBatch.length} scene · {omniBatch.length * 15} detik bila digabung · 1 video = 1 potongan saldo ARKX Nxbot · gagal = otomatis kembali.{omniBatchVoice ? <> Suara narator tetap: <strong className="text-slate-800">{omniBatchVoice} · natural</strong> untuk semua scene.</> : null}</p>
                    </div>
                  </div>
                  <div className="grid gap-2 mb-4">
                    {omniBatch.map((b, i) => (
                      <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 bg-slate-50">
                        <div className="flex items-center gap-2 min-w-[140px]">
                          {b.status === 'done' && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                          {b.status === 'running' && <Loader2 className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />}
                          {b.status === 'error' && <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />}
                          {b.status === 'idle' && <span className="w-4 h-4 inline-block rounded-full border border-slate-300 shrink-0" />}
                          <span className="text-sm font-bold text-slate-900">Scene {b.scene}</span>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 bg-indigo-50 border border-indigo-100 rounded px-2 py-0.5">{b.role}</span>
                        </div>
                        <div className="flex-1 min-w-0">
                          {b.status === 'error'
                            ? <p className="text-xs text-rose-600 break-words">{b.error}</p>
                            : <p className="text-xs text-slate-500 truncate">{b.status === 'done' ? (b.perluFinishingUlang ? 'Selesai · klaim bersih lama belum terverifikasi skor template' : `Job ${b.jobId || ''} · selesai · bersih terverifikasi`) : b.status === 'running' ? 'Sedang dibuat ARKX Nxbot…' : 'Menunggu giliran…'}</p>}
                        </div>
                        {b.status === 'done' && b.url && <a href={b.url} download={`arkx-health-scene-${b.scene}.mp4`} className="text-xs font-bold text-indigo-600 hover:text-indigo-800 shrink-0">Unduh MP4</a>}
                        {b.status === 'done' && <button type="button" onClick={() => void finishingUlangScenes([i])} disabled={loadingOmniBatch || mergingBatch} className="text-xs font-bold text-amber-700 hover:text-amber-900 disabled:opacity-50 shrink-0">Finishing ulang watermark</button>}
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {omniBatch.some(b => b.status === 'error') && (
                      <button onClick={retryFailedScenes} disabled={loadingOmniBatch || mergingBatch} className="inline-flex items-center gap-2 px-4 py-2.5 border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-xs font-bold rounded-xl transition-colors">
                        <Loader2 className={`w-4 h-4 ${loadingOmniBatch ? 'animate-spin' : 'hidden'}`} /> Ulangi Scene Gagal ({omniBatch.filter(b => b.status === 'error').length})
                      </button>
                    )}
                    <button
                      onClick={() => mergeBatchVideos(omniBatch.filter(b => b.status === 'done' && b.url).map(b => b.url as string))}
                      disabled={loadingOmniBatch || mergingBatch || omniBatch.filter(b => b.status === 'done' && b.url).length < 2}
                      className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold rounded-xl transition-colors shadow-sm"
                    >
                      {mergingBatch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Video className="w-4 h-4" />}
                      Gabungkan {omniBatch.filter(b => b.status === 'done' && b.url).length} Scene Jadi 1 Video ({omniBatch.filter(b => b.status === 'done' && b.url).length * 15} dtk)
                    </button>
                  </div>
                  {omniMerged && (
                    <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
                        <p className="text-sm font-bold text-emerald-800"><Check className="w-4 h-4 inline mr-1" />Gabungan {omniMerged.scenes} scene siap — {omniMerged.scenes * 15} detik</p>
                        <a href={omniMerged.url} download={`arkx-health-anim-${omniMerged.scenes}-scene-${omniMerged.scenes * 15}detik.mp4`} className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition-colors"><Video className="w-4 h-4" /> Unduh MP4</a>
                      </div>
                      <div className="rounded-xl overflow-hidden bg-slate-900 border border-emerald-100 flex justify-center"><video src={omniMerged.url} controls playsInline preload="metadata" aria-label="Video gabungan semua scene" className="w-full max-h-[480px]" /></div>
                      <p className="text-[11px] text-emerald-800/80 mt-2">Hasil gabungan disimpan di server — tetap bisa diunduh setelah tab ditutup.</p>
                    </div>
                  )}
                  <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm font-bold text-slate-800">Caption + Hashtag siap posting</p>
                      <button type="button" onClick={buatCaptionHashtag} disabled={loadingCaption} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">
                        {loadingCaption ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                        {loadingCaption ? 'Membuat caption…' : omniCaption ? 'Buat ulang caption' : 'Buat caption + hashtag'}
                      </button>
                    </div>
                    {omniCaption ? (
                      <div className="mt-3 rounded-xl border border-slate-200 bg-white p-4">
                        {omniCaption.judul ? <p className="text-sm font-extrabold text-slate-900">{omniCaption.judul}</p> : null}
                        {omniCaption.caption ? <p className="mt-1.5 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{omniCaption.caption}</p> : null}
                        {omniCaption.hashtags.length ? <p className="mt-2 text-sm font-medium text-indigo-600 leading-relaxed">{omniCaption.hashtags.join(' ')}</p> : null}
                        <button type="button" onClick={salinCaption} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700">
                          {captionTersalin ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                          {captionTersalin ? 'Tersalin' : 'Salin caption'}
                        </button>
                      </div>
                    ) : (
                      <p className="mt-2 text-[11px] text-slate-500 leading-relaxed">Judul, caption, dan hashtag dibuat AI dari narasi video ini, tinggal salin saat posting.</p>
                    )}
                  </div>
                </section>}

                {omniVideo && <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm anim-fade-in-up" aria-label="Hasil video Omni Flash">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
                    <div><h3 className="text-lg font-bold text-slate-900 flex items-center gap-2"><Check className="w-5 h-5 text-emerald-600" /> Video Omni Flash siap</h3><p className="text-xs text-slate-500 mt-1">15 detik · {omniVideo.aspectRatio} · MP4 · 720p</p></div>
                    <a href={omniVideo.url} download="arkx-omni-flash-15-detik.mp4" className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm px-5 py-3 rounded-xl"><Video className="w-4 h-4" /> Unduh MP4</a>
                  </div>
                  <div className="rounded-xl overflow-hidden bg-slate-900 border border-slate-200 flex justify-center"><video src={omniVideo.url} controls playsInline preload="metadata" aria-label="Video Omni Flash 15 detik" className="w-full max-h-[560px]" /></div>
                  <p className="text-xs text-slate-500 mt-4 leading-relaxed">Unduh sebelum menutup tab atau membuat video baru. Hasil sementara berada di memori browser, bukan galeri publik.</p>
                  {omniVideo.interactionId && <p className="text-xs text-slate-400 mt-2 break-all">Job ID ARKX Nxbot: {omniVideo.interactionId}</p>}
                </section>}

                {omniConfirmOpen && <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={event => { if (event.target === event.currentTarget) setOmniConfirmOpen(false); }}>
                  <section role="dialog" aria-modal="true" aria-labelledby="omni-confirm-title" aria-describedby="omni-confirm-note" className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl p-6 sm:p-8 anim-zoom-in max-h-[90vh] overflow-y-auto">
                    <div className="flex items-start justify-between gap-4 mb-4"><h3 id="omni-confirm-title" className="text-xl font-bold text-slate-900">Konfirmasi generasi video</h3><button onClick={() => setOmniConfirmOpen(false)} aria-label="Tutup konfirmasi" className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"><X className="w-5 h-5" /></button></div>
                    <p id="omni-confirm-note" className="text-sm text-slate-600 leading-relaxed mb-5">{omniConfirmMode === 'batch'
                      ? <>Anda akan membuat <strong>{omniScenes.length} video (1 video per scene, masing-masing 15 detik)</strong> lewat ARKX Nxbot, lalu menggabungkannya otomatis jadi <strong>satu video {omniScenes.length * 15} detik</strong> via ffmpeg. Biaya dipotong dari <strong>saldo ARKX Nxbot</strong> Anda <strong>per video</strong> (gratis bila paket Unlimited / admin) dan dikembalikan otomatis untuk scene yang gagal.{omniScenesSource === 'narasi' ? <> Voice-over memakai <strong>satu suara natural yang sama ({omniNarasiVoice})</strong> untuk semua scene dan memakai kuota AI harian per scene; tidak ada potongan saldo ARKX Nxbot tambahan untuk suara.</> : null}</>
                      : <>Anda akan membuat <strong>satu video 15 detik</strong> lewat ARKX Nxbot. Biaya dipotong dari <strong>saldo ARKX Nxbot</strong> Anda (gratis bila paket Unlimited aktif) dan dikembalikan otomatis bila gagal.</>}
                    </p>
                    <dl className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-sm mb-5"><div className="flex justify-between gap-3"><dt className="text-slate-500">Model</dt><dd className="font-bold text-slate-800 text-xs">ARKX Nxbot · Omni Flash 1.2</dd></div><div className="flex justify-between gap-3"><dt className="text-slate-500">Output</dt><dd className="font-bold text-slate-800">{omniConfirmMode === 'batch' ? `${omniScenes.length} video · ${omniScenes.length * 15} detik (digabung jadi 1)` : '1 video · 15 detik'}</dd></div><div className="flex justify-between gap-3"><dt className="text-slate-500">Format</dt><dd className="font-bold text-slate-800">{omniAspectRatio} · 720p</dd></div>{omniConfirmMode === 'batch' && omniScenesSource === 'narasi' ? <div className="flex justify-between gap-3"><dt className="text-slate-500">Suara narator</dt><dd className="font-bold text-slate-800">{omniNarasiVoice} · natural · tetap</dd></div> : null}</dl>
                    <p className="text-xs text-slate-500 leading-relaxed mb-6">Topik dikirim ke ARKX Nxbot memakai kunci server. Tidak ada permintaan sebelum Anda menekan tombol lanjut di bawah, dan submit tidak diulang otomatis setelah job terbentuk.</p>
                    <div className="flex flex-col sm:flex-row gap-3"><button onClick={() => setOmniConfirmOpen(false)} className="px-4 py-3 border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 font-bold">Batal</button><button onClick={() => omniConfirmMode === 'batch' ? confirmOmniBatch() : confirmOmniFlash()} className="flex-1 px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl">{omniConfirmMode === 'batch' ? `Lanjutkan · Buat ${omniScenes.length} Scene` : 'Lanjutkan · Buat 15 Detik'}</button></div>
                  </section>
                </div>}
              </div>
            )}

            {activeTab === 'affiliate' && (
              <div className="space-y-6">
                <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
                  <h2 className="text-2xl font-bold text-slate-900 mb-2">Animasi Affiliate</h2>
                  <p className="text-sm font-medium text-slate-500 mb-8">Upload foto produk dan deskripsi, AI akan membuatkan ide konten affiliate yang menarik dan aman dari overclaim.</p>
                  
                  <div className="space-y-6">
                    <div className="relative border-2 border-dashed border-slate-300 rounded-2xl p-8 flex flex-col items-center justify-center transition-colors hover:border-indigo-400 bg-slate-50 hover:bg-indigo-50/50">
                      <input 
                        type="file" 
                        accept="image/*" 
                        onChange={(e) => { setAffiliatePhoto(e.target.files?.[0] || null); e.currentTarget.value = ''; }}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                      <div className="flex flex-col items-center gap-3">
                        {affiliateProductPhoto ? (
                          <div className="relative w-32 h-32 rounded-xl overflow-hidden border border-slate-200 shadow-md">
                            <img 
                              src={affiliatePhotoPreview || ''} 
                              alt="Preview" 
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                            <div className="absolute inset-0 bg-slate-900/40 flex items-center justify-center opacity-0 hover:opacity-100 transition-opacity">
                              <p className="text-[10px] text-white font-bold uppercase tracking-wider">Ganti Foto</p>
                            </div>
                          </div>
                        ) : (
                          <div className="w-16 h-16 rounded-full bg-white border border-slate-200 shadow-sm flex items-center justify-center text-slate-400">
                            <ImageIcon className="w-8 h-8" />
                          </div>
                        )}
                        <div className="text-center">
                          <p className="text-sm font-bold text-slate-700">{affiliateProductPhoto ? affiliateProductPhoto.name : 'Klik atau drag foto produk ke sini'}</p>
                          <p className="text-xs font-medium text-slate-500 mt-1">Format: JPG, PNG, WEBP (Maks 10MB)</p>
                        </div>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <label className="text-xs font-bold text-slate-500 ml-1 uppercase tracking-wider">Deskripsi Produk (Optional)</label>
                        <textarea 
                          value={affiliateProductDesc}
                          onChange={(e) => setAffiliateProductDesc(e.target.value)}
                          placeholder="Contoh: Sepatu lari ringan dengan teknologi cushion terbaru..."
                          className="w-full bg-white border border-slate-200 rounded-xl p-4 text-slate-900 font-medium placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 min-h-[120px] resize-none transition-all"
                        />
                      </div>
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 shadow-sm h-[70px] flex items-center">
                        <label className="flex items-center gap-3 cursor-pointer w-full">
                          <div className="relative shrink-0">
                            <input type="checkbox" className="sr-only" checked={affiliateNoOverclaim} onChange={(e) => setAffiliateNoOverclaim(e.target.checked)} />
                            <div className={`block w-12 h-7 rounded-full transition-colors shadow-inner ${affiliateNoOverclaim ? 'bg-emerald-500' : 'bg-slate-300'}`}></div>
                            <div className={`absolute left-1 top-1 bg-white w-5 h-5 rounded-full transition-transform shadow-sm ${affiliateNoOverclaim ? 'transform translate-x-5' : ''}`}></div>
                          </div>
                          <div className="overflow-hidden">
                            <span className="text-sm font-bold text-emerald-900 block truncate">Filter Anti Overclaim</span>
                            <span className="text-xs font-medium text-emerald-700 truncate block">Wajib Aktif untuk TikTok</span>
                          </div>
                        </label>
                      </div>
                    </div>

                    <div className="flex gap-3">
                      <button 
                        onClick={() => generateAffiliateIdeas(false)} 
                        disabled={loadingAffiliateIdeas || (!affiliateProductDesc && !affiliateProductPhoto)} 
                        className="flex-1 py-4 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-md shadow-slate-900/20 active:scale-95"
                      >
                        {loadingAffiliateIdeas ? <Loader2 className="w-5 h-5 animate-spin" /> : <Sparkles className="w-5 h-5" />} 
                        {loadingAffiliateIdeas ? 'Menganalisa...' : 'Generate Ide Affiliate'}
                      </button>
                      
                      {(loadingAffiliateIdeas || affiliateIdeas.length > 0) && (
                        <button 
                          onClick={() => {
                            setAffiliateIdeas([]);
                            setAffiliateScript([]);
                            setAffiliatePhoto(null);
                            setAffiliateProductDesc('');
                            setAppError('');
                            setProgress(0);
                            setLoadingAffiliateIdeas(false);
                            if (progressInterval.current) clearInterval(progressInterval.current);
                          }}
                          className="px-5 py-4 bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-slate-500 rounded-xl transition-all shadow-sm"
                          title="Reset Semua"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <ProgressBar progress={progress} loading={loadingAffiliateIdeas} />
                </div>

                {affiliateIdeas.length > 0 && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between px-2">
                      <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider">Ide Konten Affiliate</h3>
                      <button 
                        onClick={() => generateAffiliateIdeas(true)}
                        disabled={loadingAffiliateIdeas}
                        className="flex items-center gap-2 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-4 py-2 rounded-lg border border-indigo-200 transition-all disabled:opacity-50"
                      >
                        {loadingAffiliateIdeas ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                        Generate Ide Lainnya
                      </button>
                    </div>
                    <div className="grid gap-5">
                      {affiliateIdeas.map((idea, idx) => (
                        <div key={idx} className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm relative group anim-fade-in-up">
                          <button 
                            onClick={() => {
                              const updated = [...affiliateIdeas];
                              updated.splice(idx, 1);
                              setAffiliateIdeas(updated);
                            }}
                            className="absolute top-4 right-4 p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-lg opacity-0 group-hover:opacity-100 transition-all"
                            title="Hapus Ide"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                          <div className="pr-10 mb-5">
                            <h4 className="text-lg font-bold text-slate-900 mb-2">{idea.title}</h4>
                            <p className="text-slate-600 font-medium text-sm leading-relaxed">{idea.description}</p>
                          </div>
                          <button 
                            onClick={() => generateAffiliateScript(idea)}
                            disabled={loadingAffiliateScript}
                            className="inline-flex items-center gap-2 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-5 py-2.5 rounded-xl shadow-md shadow-indigo-600/20 transition-all active:scale-95"
                          >
                            {loadingAffiliateScript ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />} Gunakan Ide & Buat Naskah
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {affiliateScript.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-6 gap-4">
                      <h2 className="text-xl font-bold text-slate-900">Naskah Affiliate (Bisa Diedit)</h2>
                      <button 
                        onClick={resetAffiliate}
                        className="text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 px-4 py-2.5 rounded-xl transition-all shadow-sm border border-rose-200 flex items-center gap-2 active:scale-95"
                      >
                        <Plus className="w-4 h-4" /> Buat Animasi Baru
                      </button>
                    </div>
                    
                    <div className="space-y-6">
                      {affiliateScript.map((scene, index) => (
                        <div key={index} className="bg-slate-50 border border-slate-200 rounded-2xl p-5 shadow-sm">
                          <div className="mb-4">
                            <span className="text-xs font-bold text-indigo-700 bg-indigo-100 px-3 py-1 rounded-full border border-indigo-200 uppercase tracking-widest">
                              Scene {scene.scene}
                            </span>
                          </div>
                          <div className="grid md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <label className="text-xs font-bold text-slate-500 ml-1 uppercase tracking-wider">Visual</label>
                              <textarea 
                                value={scene.visual}
                                onChange={(e) => {
                                  const updated = [...affiliateScript];
                                  updated[index].visual = e.target.value;
                                  setAffiliateScript(updated);
                                }}
                                className="w-full bg-white border border-slate-200 rounded-xl p-4 text-sm font-medium text-slate-700 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 min-h-[100px] resize-none shadow-sm"
                              />
                            </div>
                            <div className="space-y-2">
                              <label className="text-xs font-bold text-slate-500 ml-1 uppercase tracking-wider">Voice Over</label>
                              <textarea 
                                value={scene.voiceover}
                                onChange={(e) => {
                                  const updated = [...affiliateScript];
                                  updated[index].voiceover = e.target.value;
                                  setAffiliateScript(updated);
                                }}
                                className="w-full bg-white border border-slate-200 rounded-xl p-4 text-sm font-medium text-slate-700 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 min-h-[100px] resize-none shadow-sm"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3 mt-8">
                      <button 
                        onClick={generateAffiliatePrompts}
                        disabled={loadingPrompts}
                        className="flex-1 flex items-center justify-center gap-2 py-4 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl transition-all shadow-md shadow-slate-900/20 active:scale-95"
                      >
                        {loadingPrompts ? <Loader2 className="w-5 h-5 animate-spin" /> : <ImageIcon className="w-5 h-5" />}
                        Generate Prompt
                      </button>
                    </div>
                    {prompts.length > 0 && (
                      <div className="mt-3 flex items-stretch gap-2">
                        <select value={omniSceneCount} onChange={e => setOmniSceneCount(Number(e.target.value))} disabled={loadingBridge} className="bg-white border border-slate-200 text-slate-700 text-xs font-bold rounded-lg px-2 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-100" title="Jumlah scene — masing-masing 15 detik (Omni Flash 1.2)">
                          {[3, 4, 6].map(n => <option key={n} value={n}>{n} scene × 15 dtk</option>)}
                        </select>
                        <button
                          onClick={bridgeAffiliateToOmniBatch}
                          disabled={loadingBridge}
                          className="flex-1 flex items-center justify-center gap-2 py-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold rounded-xl transition-all shadow-md active:scale-95"
                          title="AI menyesuaikan narasi & scene: 3/4/6 scene × 15 detik (Omni Flash 1.2), 1 video per scene, digabung otomatis via ffmpeg"
                        >
                          {loadingBridge ? <Loader2 className="w-5 h-5 animate-spin" /> : <Zap className="w-5 h-5" />} Generate Omni per Scene + Gabung via FFmpeg
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'analyze' && (
              <div className="space-y-6">
                <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
                  <h2 className="text-2xl font-bold text-slate-900 mb-2">Analisa Konten Video</h2>
                  <p className="text-sm font-medium text-slate-500 mb-6">Upload video referensi, AI akan membedah setiap scene menjadi Prompt Video, Deskripsi Background, dan Voiceover yang bisa Anda edit atau jadikan ulang di Omni Flash.</p>
                  
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-8">
                    <h3 className="text-sm font-bold text-amber-800 mb-2 flex items-center gap-2"><Lightbulb className="w-4 h-4" /> Cara Penggunaan Fitur Ini:</h3>
                    <ol className="list-decimal list-inside text-xs font-medium text-amber-700 space-y-1.5 ml-1">
                      <li>Upload video referensi yang ingin dianalisa (format MP4/WebM, maksimal 10MB).</li>
                      <li>Klik <strong>Mulai Analisa Video</strong> dan tunggu AI memproses setiap scene.</li>
                      <li>Setelah hasil keluar, Anda bisa <strong>Copy Scene Ini</strong> untuk disimpan.</li>
                      <li>Gunakan tombol <strong>Gunakan di Omni Flash</strong> untuk memproses ulang naskah tersebut menjadi video 3D animasi baru.</li>
                    </ol>
                  </div>
                  
                  <div className="space-y-6">
                    <div className="relative border-2 border-dashed border-slate-300 rounded-2xl p-8 flex flex-col items-center justify-center transition-colors hover:border-indigo-400 bg-slate-50 hover:bg-indigo-50/50">
                      <input 
                        type="file" 
                        accept="video/*" 
                        onChange={(e) => setAnalysisVideo(e.target.files?.[0] || null)}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                      <div className="flex flex-col items-center gap-3">
                        <div className="w-16 h-16 rounded-full bg-white border border-slate-200 shadow-sm flex items-center justify-center text-slate-400">
                          <Upload className="w-8 h-8" />
                        </div>
                        <div className="text-center">
                          <p className="text-sm font-bold text-slate-700">{analysisVideo ? analysisVideo.name : 'Klik atau drag video ke sini'}</p>
                          <p className="text-xs font-medium text-slate-500 mt-1">Format: MP4, WebM (Maksimal 10MB disarankan)</p>
                        </div>
                      </div>
                    </div>

                    <button 
                      onClick={generateAnalysis} 
                      disabled={loadingAnalysis || !analysisVideo} 
                      className="w-full py-4 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-md shadow-slate-900/20 active:scale-95"
                    >
                      {loadingAnalysis ? <Loader2 className="w-5 h-5 animate-spin" /> : <ScanSearch className="w-5 h-5" />} Mulai Analisa Video
                    </button>
                  </div>
                  <ProgressBar progress={progress} loading={loadingAnalysis} />
                </div>

                {analysisResult.length > 0 && (
                  <div className="space-y-4 anim-fade-in-up">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-2 gap-3">
                      <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider">Hasil Analisa Scene</h3>
                      <div className="flex flex-wrap gap-2 items-center">
                        <select 
                          value={globalPromptStyle} 
                          onChange={(e) => setGlobalPromptStyle(e.target.value)} 
                          className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 shadow-sm appearance-none"
                          title="Pilih Visual Style"
                        >
                          <option value="Microscopic 3D Pixar-style">Microscopic 3D Pixar-style</option>
                          <option value="TikSehat">TikSehat</option>
                          <option value="Sehat30Hari">Sehat30Hari</option>
                          <option value="SiKawanSehat">SiKawanSehat</option>
                         <option value="BodyTalk">BodyTalk</option>
                         <option value="Pixar 3D Cartoon">Pixar 3D Cartoon</option>
                         <option value="Claymorphism 3D">Claymorphism 3D</option>
                         <option value="2D Flat Illustration">2D Flat Illustration</option>
                         <option value="Whiteboard Animation">Whiteboard Animation</option>
                         <option value="Watercolor Storybook">Watercolor Storybook</option>
                         <option value="Isometric 3D">Isometric 3D</option>
                         <option value="Comic Book Bold">Comic Book Bold</option>
                         <option value="Anime Style">Anime Style</option>
                         <option value="Realistic 3D">Realistic 3D</option>
                         <option value="Sinematik Realistis">Sinematik Realistis</option>
                        </select>
                        <button 
                          onClick={() => {
                            const scriptText = analysisResult.map(s => `Scene ${s.scene_number}:\nVisual: ${s.background_description}\nPrompt: ${s.video_prompt}\nVoiceover: ${s.text_content}`).join('\n\n');
                            setOmniIdea(scriptText); 
                            setActiveTab('omni_flash');
                          }}
                          className="text-xs font-bold text-indigo-700 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-4 py-2 rounded-lg transition-colors shadow-sm border border-indigo-200"
                        >
                          Gunakan di Omni Flash
                        </button>
                        <button 
                          onClick={resetAnalysis}
                          className="text-xs font-bold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 px-4 py-2 rounded-lg transition-colors shadow-sm border border-rose-200"
                        >
                          Analisa Baru
                        </button>
                      </div>
                    </div>
                    
                    <div className="grid gap-4">
                      {analysisResult.map((scene, idx) => (
                        <div key={idx} className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50 gap-3">
                            <span className="font-bold text-sm text-slate-800 shrink-0">Scene {scene.scene_number}</span>
                            <CopyButton 
                              text={`Prompt: ${scene.video_prompt}\nBackground: ${scene.background_description}\nText: ${scene.text_content}`} 
                              label="Copy Scene Ini"
                              className="w-full sm:w-auto flex items-center justify-center gap-1.5 bg-white hover:bg-slate-100 text-indigo-600 px-4 py-2 rounded-xl text-xs font-bold transition-all border border-slate-200 active:scale-95 shadow-sm"
                            />
                          </div>
                          <div className="p-5 space-y-4">
                            <div>
                              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-1">Video Prompt</span>
                              <p className="text-sm text-indigo-700 font-mono bg-indigo-50 p-3 rounded-xl border border-indigo-100">{scene.video_prompt}</p>
                            </div>
                            <div className="grid sm:grid-cols-2 gap-4">
                              <div>
                                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-1">Background</span>
                                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
                                  <p className="text-xs font-medium text-slate-600 leading-relaxed">{scene.background_description}</p>
                                </div>
                              </div>
                              <div>
                                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-1">Text / Voiceover</span>
                                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
                                  <p className="text-xs text-slate-800 font-medium italic">"{scene.text_content}"</p>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'prompts' && (
              <div className="bg-white border border-slate-200 rounded-2xl p-6 relative overflow-hidden shadow-sm">
                <div className="absolute top-0 right-0 p-8 opacity-5 pointer-events-none">
                  <ImageIcon className="w-40 h-40 text-indigo-900" />
                </div>
                <div className="relative z-10">
                  <div className="flex items-center justify-between mb-2">
                    <h2 className="text-xl font-bold text-slate-900">Video Prompt Viewer</h2>
                    {prompts.length > 0 && (
                       <button 
                         onClick={() => setPrompts([])}
                         className="flex items-center gap-2 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors shadow-sm"
                       >
                         <Trash2 className="w-3.5 h-3.5" /> Bersihkan Prompt
                       </button>
                    )}
                  </div>
                  <p className="text-sm font-medium text-slate-500 mb-6">Tab ini digunakan untuk melihat dan menyalin prompt yang telah di-generate dari fitur lain.</p>
                  
                  {prompts.some(p => p.holding_product) && (
                    <div className="bg-amber-50 border border-amber-200 p-4 rounded-xl mb-6 shadow-sm">
                      <h4 className="text-sm font-bold text-amber-800 flex items-center gap-2 mb-1">
                        <AlertCircle className="w-4 h-4" /> Instruksi Khusus AI Generator
                      </h4>
                      <p className="text-xs font-medium text-amber-700 leading-relaxed ml-6">
                        Terdapat tag <strong>[Pegang Produk]</strong> pada beberapa scene di bawah. Ini berarti saat Anda memasukkan "Image Prompt" ke AI Image Generator (seperti Midjourney atau fitur referensi gambar di AI lain), Anda <strong>DIWAJIBKAN untuk meng-upload / memasukkan Foto Produk</strong> asli Anda sebagai referensi (image-to-image prompt) agar AI bisa menyatukan produk ke tangan karakter 3D.
                      </p>
                    </div>
                  )}

                  {prompts.length > 0 ? (
                    <div className="space-y-6">
                      <div className="flex flex-wrap justify-end gap-2 px-2 mb-2">
                        <select value={omniSceneCount} onChange={e => setOmniSceneCount(Number(e.target.value))} disabled={loadingBridge} className="bg-white border border-slate-200 text-slate-700 text-xs font-bold rounded-lg px-2 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-100" title="Jumlah scene — masing-masing 15 detik (Omni Flash 1.2)">
                          {[3, 4, 6].map(n => <option key={n} value={n}>{n} scene × 15 dtk</option>)}
                        </select>
                        <button
                          onClick={bridgeAffiliateToOmniBatch}
                          disabled={loadingBridge}
                          className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white px-4 py-2 rounded-lg text-xs font-bold transition-all shadow-sm active:scale-95"
                          title="AI menyesuaikan narasi & jumlah scene, lalu 1 video per scene digabung otomatis via ffmpeg"
                        >
                          {loadingBridge ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />} Generate Omni per Scene + Gabung FFmpeg
                        </button>
                      </div>
                      <div className="flex justify-end px-2">
                        <CopyButton 
                          text={prompts.map(p => `Scene ${p.scene} (${p.duration_seconds}s):\n${p.image_prompt ? `Image Prompt:\n${p.image_prompt}\n\n` : ''}${p.video_prompt ? `Video Prompt:\n${p.video_prompt}\n\n` : ''}Voiceover:\n${p.voiceover}`).join('\n\n---\n\n')} 
                          label="Copy Semua Scene"
                          className="flex items-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2 rounded-lg text-xs font-bold transition-colors shadow-sm"
                        />
                      </div>
                      
                      <div className="grid gap-6">
                        {prompts.map((p, idx) => (
                          <div key={idx} className="bg-white border border-slate-200 rounded-2xl overflow-hidden anim-fade-in-up shadow-sm">
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50 gap-3">
                              <div className="flex items-center gap-3">
                                <span className="font-bold text-sm text-slate-800 shrink-0">Scene {p.scene} ({p.duration_seconds}s)</span>
                                {p.holding_product && (
                                  <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded border border-amber-200 uppercase tracking-wider shrink-0 flex items-center gap-1">
                                    <AlertCircle className="w-3 h-3"/> Pegang Produk
                                  </span>
                                )}
                              </div>
                              <div className="flex w-full sm:w-auto gap-2">
                                {p.image_prompt && (
                                  <CopyButton 
                                    text={p.image_prompt} 
                                    label="Copy Image Prompt"
                                    className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 bg-white hover:bg-slate-100 text-indigo-600 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border border-slate-200 shadow-sm"
                                  />
                                )}
                                {p.video_prompt && (
                                  <CopyButton 
                                    text={`${p.video_prompt}\n\nVoiceover:\n"${p.voiceover}"`} 
                                    label="Copy Video Prompt"
                                    className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 bg-white hover:bg-slate-100 text-emerald-600 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border border-slate-200 shadow-sm"
                                  />
                                )}
                              </div>
                            </div>
                            
                            <div className="p-5">
                              <div className="grid md:grid-cols-2 gap-5">
                                {/* Kolom Kiri: Image Prompt */}
                                {p.image_prompt && (
                                  <div className="flex flex-col h-full bg-slate-50 rounded-xl border border-slate-200 p-4">
                                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-3 flex items-center gap-1.5">
                                      <ImageIcon className="w-3.5 h-3.5 text-indigo-500" />
                                      Image Prompt
                                    </span>
                                    <p className="text-sm text-indigo-800 font-mono leading-relaxed flex-1">{p.image_prompt}</p>
                                  </div>
                                )}

                                {/* Kolom Kanan: Video Prompt & Voiceover */}
                                <div className="flex flex-col h-full space-y-4">
                                  {p.video_prompt && (
                                    <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 flex-1">
                                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-3 flex items-center gap-1.5">
                                        <ImagePlay className="w-3.5 h-3.5 text-emerald-500" />
                                        Video Prompt (Gunakan Gambar Hasil Generate)
                                      </span>
                                      <p className="text-sm text-slate-700 font-mono leading-relaxed">{p.video_prompt}</p>
                                    </div>
                                  )}
                                  
                                  {/* Voiceover nempel di bawah Video Prompt */}
                                  <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-start gap-3">
                                    <PlayCircle className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />
                                    <div>
                                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Voiceover</span>
                                      <p className="text-sm text-slate-800 font-medium italic leading-relaxed">"{p.voiceover}"</p>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-12 bg-slate-50 rounded-xl border border-slate-200 border-dashed">
                      <ImageIcon className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                      <p className="text-sm font-bold text-slate-500">Belum ada prompt yang dihasilkan.</p>
                      <p className="text-xs font-medium text-slate-400 mt-1">Gunakan fitur Animasi Affiliate atau Naskah Custom terlebih dahulu.</p>
                    </div>
                  )}
                </div>
              </div>
            )}
      </div>
    </div>

      {aiSettingsOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={event => { if (event.target === event.currentTarget) setAiSettingsOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="ai-settings-title" className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl p-6 sm:p-8 anim-zoom-in max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3 mb-3"><h2 id="ai-settings-title" className="text-xl font-bold text-slate-900 flex items-center gap-2"><KeyRound className="w-5 h-5 text-indigo-600" /> Pengaturan AI</h2><button onClick={() => setAiSettingsOpen(false)} aria-label="Tutup pengaturan AI" className="p-2 rounded-lg hover:bg-slate-100 text-slate-500"><X className="w-5 h-5" /></button></div>
            <p className="text-sm text-slate-500 leading-relaxed mb-6">Narasi &amp; prompt scene dibuat lewat relay <code>/api/public/studio-ai</code> dengan kunci Gemini milik server — member tidak perlu (dan tidak bisa) menyimpan key sendiri. Refresh / login ulang tidak akan meminta isi key lagi.</p>
            {aiServer.loading ? (
              <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500 text-center">Memeriksa status kunci server…</div>
            ) : aiServer.configured ? (
              <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 leading-relaxed">✅ <b>Kunci Gemini server AKTIF</b>{aiDailyCap != null && <> — batas <b>{aiDailyCap} panggilan/hari</b> per member</>}{aiUsed != null && <> (hari ini kamu terpakai <b>{aiUsed}{aiDailyCap != null ? `/${aiDailyCap}` : ''}</b>)</>}. Fitur generasi siap dipakai.</div>
            ) : aiServer.configured === false ? (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 leading-relaxed">⚠️ <b>Kunci Gemini server BELUM diisi.</b> {pengaturanDikunci ? <>Minta admin menambahkan <code>"studio_gemini_key"</code> di <b>System Settings → AI Studio (Gemini)</b>.</> : <>Isi di <b>System Settings → AI Studio (Gemini)</b> supaya fitur generasi aktif untuk semua member Pro / Unlimited.</>}</div>
            ) : (
              <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500 leading-relaxed">Tidak bisa menghubungi server untuk memeriksa status kunci. Coba muat ulang halaman.</div>
            )}
            {!pengaturanDikunci && <p className="-mt-2 mb-4 text-[11px] text-slate-400 leading-relaxed">Kunci Gemini dikelola di <b>Admin → System Settings → AI Studio (Gemini)</b> — bukan di halaman ini. Halaman ini hanya memilih model.</p>}
            <form onSubmit={saveAiModel} className="space-y-4">
              <div><label htmlFor="gemini-model" className="block text-sm font-bold text-slate-700 mb-2">Model Gemini</label><input id="gemini-model" type="text" value={aiModel} onChange={e => setAiModel(e.target.value)} disabled={pengaturanDikunci} placeholder="gemini-3.1-flash-lite" className="w-full border border-slate-200 rounded-xl px-4 py-3 text-slate-900 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed" />{pengaturanDikunci && <p className="text-xs text-amber-700 mt-2 flex items-center gap-1"><Lock className="w-3.5 h-3.5" /> Model dikunci oleh admin: member tidak bisa mengubahnya.</p>}</div>
              <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-4 text-xs text-indigo-800 leading-relaxed">Prompt dan file yang Anda proses dikirim lewat relay server ke Google Gemini (kunci milik server, kuota dihitung per member per hari). Video dibuat oleh ARKX Nxbot memakai saldo ARKX Nxbot Anda.</div>
              <div className="flex flex-wrap gap-3 pt-2"><button type="submit" className="flex-1 px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl">Simpan model</button><button type="button" onClick={() => setAiSettingsOpen(false)} className="px-4 py-3 border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 font-semibold">Tutup</button></div>
            </form>
          </section>
        </div>
      )}
    </>
  );
};

export default function App() {
  return <HealthAnimTool />;
}
