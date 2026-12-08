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
import { chargeNexabotWallet, refundNexabotWallet } from '@/lib/nexabotWallet';
import { startGenerationTask, removeActiveTask } from '@/lib/backgroundTasks';
import { runNexabotJobWithSessionFallback } from '@/pages/image-to-video/nexabotSessionFallback';
import { concatVideosFFmpeg, replaceVideoAudioFFmpeg } from '@/lib/ffmpeg-compress';
import { fetchVideoFile } from '@/lib/videoChunks';
import {
  potongVoiceoverOmni,
  susunPromptVideoOmni,
  susunPromptVideoNarasiBebas,
  susunPromptVideoDracin,
  pastikanKarakterKonsisten,
  MAKS_KATA_VOICEOVER,
  MAKS_KATA_DIALOG_DRACIN,
  MIN_KATA_DIALOG_DRACIN,
  NARASI_VOICE_OPTIONS,
  DEFAULT_NARASI_VOICE,
  isNarasiVoiceId,
  type NarasiVoiceId,
  MAKS_JUDUL_DRACIN,
  MAKS_TOKOH_DRACIN,
  MIN_TOKOH_DRACIN,
  GAYA_DRACIN,
  MAKS_ARAH_LANJUTAN,
  DRACIN_BIBLE_KEY,
  DRACIN_HISTORY_KEY,
  buatBibleDracinKosong,
  buatTokohDracinKosong,
  cariSuaraDracinBelumDipakai,
  validasiDracinBible,
  parseDracinBible,
  parseDracinHistory,
  susunBibleTeks,
  tempelBibleKePromptVideo,
  pastikanGayaDracin,
  peranDracinUntukJumlah,
  peranDracinLanjutan,
  potongArahLanjutan,
  potongRingkasanEpisode,
  susunKonteksContinue,
  suaraUntukSpeakerDracin,
  genderSuaraDracin,
  suaraDracinUntukGender,
  tebakGenderTokohDracin,
  seimbangkanPembicaraDracin,
  apakahNarasiDracin,
  CONTOH_DIALOG_DRACIN,
  tokohDracinTerisi,
  validasiNamaTokohDracin,
  parseTokohDracinOtomatis,
  gantiNamaTokohDiScene,
  gantiNamaTokohDiHistory,
  type DracinBible,
  type DracinEpisode,
  type DracinHistory,
  type DracinScene,
  type DracinTokoh,
} from '@/lib/omniScript';
import { buatVoiceoverDracinNexabot } from '@/lib/dracinTts';
import { useAuthStore } from '@/stores/authStore';
import { Lightbulb, FileText, Image as ImageIcon, Sparkles, Loader2, Check, Copy, X, ArrowRight, ArrowLeft, PlayCircle, List, Trash2, AlertCircle, Video, ScanSearch, Upload, ShoppingBag, Plus, Zap, ImagePlay, KeyRound, Lock } from 'lucide-react';

// ============================================================================
// KONFIGURASI TIPE SKEMA AI
// ============================================================================
const Type = {
  OBJECT: "OBJECT",
  ARRAY: "ARRAY",
  STRING: "STRING",
  NUMBER: "NUMBER",
  BOOLEAN: "BOOLEAN"
};

// ============================================================================
// CUSTOM STYLES (INJECTED DIRECTLY)
// ============================================================================
const CustomStyles = () => (
  <style dangerouslySetInnerHTML={{ __html: `
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Pacifico&display=swap');

    :root {
      --font-sans: 'Inter', sans-serif;
      --font-fancy: 'Pacifico', cursive;
    }

    /* Warna mengikuti token ARKXMotion Studio (src/index.css @theme). */
    body {
      font-family: var(--font-sans);
      background-color: #050510;
      color: #f5f5f5;
    }

    .font-fancy {
      font-family: var(--font-fancy);
    }

    /* Custom Scrollbar (Light Theme) */
    ::-webkit-scrollbar {
      width: 8px;
      height: 8px;
    }
    ::-webkit-scrollbar-track {
      background: #0c0c1a;
    }
    ::-webkit-scrollbar-thumb {
      background: #23233d;
      border-radius: 4px;
    }
    ::-webkit-scrollbar-thumb:hover {
      background: #33334f;
    }

    /* Selection Color */
    ::selection {
      background: rgba(0, 168, 255, 0.25);
      color: #f5f5f5;
    }

    /* Custom Animations */
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes fadeInUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes zoomIn { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
    
    .anim-fade-in { animation: fadeIn 0.3s ease-out forwards; }
    .anim-fade-in-up { animation: fadeInUp 0.4s ease-out forwards; }
    .anim-zoom-in { animation: zoomIn 0.3s ease-out forwards; }

    html, body, #root { min-height: 100%; }
    body { margin: 0; }
    .app-frame {
      width: calc(100vw - 30px); max-width: 1680px; height: calc(100vh - 50px);
      margin: 50px auto 0; border-radius: 16px 16px 0 0; background: #0c0c1a;
      border: 1px solid #1a1a2e;
      box-shadow: 0 18px 48px rgba(0,0,0,.55); overflow: hidden;
    }
    .app-sidebar { width: 272px; flex: 0 0 272px; background: #0c0c1a; box-shadow: none; border-right: 1px solid #1a1a2e; }
    .app-brand { height: 80px; flex: 0 0 80px; padding: 0 26px; border-bottom: 1px solid #f1f2f4; gap: 14px; }
    .brand-globe {
      position: relative; width: 30px; height: 30px; flex: 0 0 30px; overflow: hidden; border-radius: 50%;
      border: 1px solid #d9e2eb; background: radial-gradient(circle at 34% 27%, #c5f4ff 0 12%, #56bde5 13% 27%, #2e79bb 28% 55%, #142f70 56% 100%);
      box-shadow: inset -3px -3px 7px rgba(8,30,74,.42), 0 1px 3px rgba(15,23,42,.12);
    }
    .brand-globe:before { content: ''; position: absolute; inset: 4px 7px; border: 1px solid rgba(255,255,255,.64); border-radius: 50%; }
    .brand-globe:after { content: ''; position: absolute; left: 3px; right: 3px; top: 14px; height: 1px; background: rgba(255,255,255,.68); box-shadow: 0 -5px 0 rgba(255,255,255,.25), 0 5px 0 rgba(255,255,255,.25); }
    .font-fancy { font-family: 'Pacifico', cursive; font-size: 23px; line-height: 1; letter-spacing: -.4px; color: #141722; font-weight: 400; }
    .app-nav { padding: 24px 14px; gap: 6px; }
    .app-nav button { min-height: 47px; padding: 0 15px; border-radius: 12px; font-size: 13px; line-height: 1.35; }
    .app-sidebar-footer { padding: 16px 18px 18px; border-top: 1px solid #1a1a2e; background: #0c0c1a; }
    .app-update-badge { margin: 0 auto 13px; width: max-content; }
    .profile-card { display: flex; align-items: center; gap: 11px; padding: 10px 11px; min-height: 58px; background: #101024; border: 1px solid #1a1a2e; border-radius: 12px; box-shadow: none; }
    .profile-avatar { width: 37px; height: 37px; border-radius: 50%; display: grid; place-items: center; color: #66d3ff; background: rgba(0,168,255,.12); border: 1px solid rgba(0,168,255,.35); font-size: 14px; font-weight: 700; }
    .profile-name { color: #252834; font-size: 12px; font-weight: 700; line-height: 1.25; }
    .profile-role { color: #7f8490; font-size: 10px; margin-top: 2px; letter-spacing: .04em; }
    .profile-settings { margin-left: auto; width: 30px; height: 30px; display: grid; place-items: center; border-radius: 8px; color: #818695; }
    .profile-settings:hover { background: rgba(255,255,255,.06); color: #66d3ff; }
    .app-main { background: #050510; }
    .app-content { width: 100%; max-width: none; margin: 0; padding: 0 22px 48px; box-sizing: border-box; }
    .app-desktop-topbar { height: 80px; padding: 0 0; margin: 0; align-items: center; }
    .app-desktop-topbar button { height: 38px; border-radius: 11px; padding: 0 15px; font-size: 13px; font-weight: 600; }
    .workspace-panel { border-color: #1a1a2e; border-radius: 17px; padding: 28px 30px; box-shadow: none; }
    .workspace-panel h2 { font-size: 22px; line-height: 1.3; margin-bottom: 7px; letter-spacing: -.015em; }
    .workspace-panel input, .workspace-panel select, .workspace-panel textarea { border-radius: 12px; }
    .workspace-panel input, .workspace-panel select { min-height: 51px; padding-top: 12px; padding-bottom: 12px; font-size: 14px; }
    .workspace-panel button:disabled { background: #16162e !important; color: #6f6f80 !important; box-shadow: none !important; }
    .app-mobile-header { background: rgba(12,12,26,.96); box-shadow: none; }
    @media (max-width: 767px) {
      body { background: #050510; }
      .app-frame { width: 100%; height: 100vh; height: 100dvh; margin: 0; border-radius: 0; box-shadow: none; }
      .app-mobile-header { min-height: 70px; }
      .app-main { padding: 0; }
      .app-content { padding: 0 16px 36px; }
      .app-desktop-topbar { display: none; }
      .workspace-panel { padding: 22px 18px; border-radius: 16px; }
      .workspace-panel h2 { font-size: 21px; }
    }

    /* ================================================================
       Tema gelap ARKXMotion Studio
       ----------------------------------------------------------------
       Halaman ini memakai utilitas Tailwind versi terang (bg-white,
       text-slate-900, dst). Supaya latar dan permukaannya sama dengan app
       induk tanpa menulis ulang 1.500 baris markup, utilitas itu dipetakan
       ke token warna app (background #050510, card #0c0c1a,
       border #1a1a2e, foreground #f5f5f5, primary #00a8ff).
       ================================================================ */
    .arkx-health { background: #050510; color: #f5f5f5; }

    /* Header memakai kelas sendiri: utilitas bg-white/95 (putih transparan) tidak
       ikut tertimpa aturan kelas biasa, jadi pitanya tetap terang. */
    /* Tab langkah digeser horizontal di layar sempit; scrollbar bawaan browser
       terlalu tebal dan memotong garis bawah header, jadi disembunyikan. */
    .arkx-tabs { scrollbar-width: none; -ms-overflow-style: none; }
    .arkx-tabs::-webkit-scrollbar { display: none; height: 0; }

    .arkx-header {
      background-color: rgba(10, 10, 22, 0.92) !important;
      border-bottom-color: #1a1a2e !important;
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.03);
    }

    .arkx-health .bg-white { background-color: #0c0c1a !important; }
    .arkx-health .bg-white\\/90 { background-color: rgba(12,12,26,.92) !important; }
    .arkx-health .bg-white\\/95 { background-color: rgba(12,12,26,.96) !important; }
    .arkx-health .bg-slate-50 { background-color: #050510 !important; }
    .arkx-health .bg-slate-100 { background-color: #12122a !important; }
    .arkx-health .bg-slate-200 { background-color: #16162e !important; }
    .arkx-health .bg-indigo-50 { background-color: rgba(0,168,255,.10) !important; }
    .arkx-health .bg-indigo-100 { background-color: rgba(0,168,255,.18) !important; }
    .arkx-health .bg-rose-50 { background-color: rgba(220,38,38,.12) !important; }
    .arkx-health .bg-emerald-50 { background-color: rgba(16,185,129,.12) !important; }
    .arkx-health .bg-amber-50 { background-color: rgba(245,158,11,.12) !important; }

    .arkx-health .text-slate-900,
    .arkx-health .text-slate-800,
    .arkx-health .text-slate-700 { color: #f5f5f5 !important; }
    .arkx-health .text-slate-600,
    .arkx-health .text-slate-500 { color: #a0a0a0 !important; }
    .arkx-health .text-slate-400,
    .arkx-health .text-slate-300 { color: #7c7c8c !important; }
    .arkx-health .text-indigo-700,
    .arkx-health .text-indigo-600,
    .arkx-health .text-indigo-500 { color: #22c1ff !important; }
    .arkx-health .text-indigo-800 { color: #8fdcff !important; }
    .arkx-health .text-rose-700 { color: #fca5a5 !important; }
    .arkx-health .text-amber-700 { color: #fcd34d !important; }
    .arkx-health .text-emerald-600 { color: #34d399 !important; }

    .arkx-health .border-slate-100,
    .arkx-health .border-slate-200,
    .arkx-health .border-slate-300 { border-color: #1a1a2e !important; }
    .arkx-health .border-indigo-100,
    .arkx-health .border-indigo-200,
    .arkx-health .border-indigo-400 { border-color: rgba(0,168,255,.35) !important; }
    .arkx-health .border-rose-200 { border-color: rgba(220,38,38,.35) !important; }
    .arkx-health .border-amber-200 { border-color: rgba(245,158,11,.35) !important; }
    .arkx-health .ring-indigo-100 { --tw-ring-color: rgba(0,168,255,.22) !important; }

    .arkx-health .hover\\:bg-slate-50:hover { background-color: rgba(255,255,255,.05) !important; }
    .arkx-health .hover\\:bg-slate-100:hover { background-color: rgba(255,255,255,.07) !important; }
    .arkx-health .hover\\:bg-indigo-100:hover { background-color: rgba(0,168,255,.22) !important; }
    .arkx-health .hover\\:text-slate-800:hover { color: #ffffff !important; }
    .arkx-health .hover\\:text-indigo-600:hover,
    .arkx-health .hover\\:text-indigo-800:hover { color: #66d3ff !important; }
    .arkx-health .hover\\:border-slate-300:hover { border-color: #2a2a45 !important; }

    .arkx-health input,
    .arkx-health select,
    .arkx-health textarea {
      background-color: #101024 !important;
      border-color: #1a1a2e !important;
      color: #f5f5f5 !important;
    }
    .arkx-health input::placeholder,
    .arkx-health textarea::placeholder { color: #6f6f80 !important; }
    .arkx-health option { background-color: #0c0c1a; color: #f5f5f5; }

    .arkx-health .profile-name { color: #f5f5f5; }
    .arkx-health .profile-role { color: #a0a0a0; }
    .arkx-health .app-brand span { color: #f5f5f5; }

  `}} />
);

// ============================================================================
// KONFIGURASI SISTEM
// ============================================================================

// ============================================================================
// HELPER COMPONENTS
// ============================================================================
const CopyButton = ({ text, title, label, className }: { text: string, title?: string, label?: string, className?: string }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    try {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.left = "-999999px";
      textArea.style.top = "-999999px";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      
      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {} finally {
        document.body.removeChild(textArea);
      }
    } catch {}
  };

  if (label) {
    return (
      <button 
        onClick={handleCopy} 
        className={className || "flex items-center justify-center gap-2 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold transition-colors shadow-sm"}
        title={title || "Salin ke clipboard"}
      >
        {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
        {copied ? "Berhasil Disalin!" : label}
      </button>
    );
  }

  return (
    <button 
      onClick={handleCopy} 
      className={className || "p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"} 
      title={title || "Salin ke clipboard"}
    >
      {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
    </button>
  );
};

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
    try {
      const r = await fetch('/api/public/studio-ai/status', { cache: 'no-store' });
      const d = await r.json().catch(() => null);
      setAiServer({ configured: !!d?.configured, loading: false });
      if (Number.isFinite(Number(d?.dailyCap))) setAiDailyCap(Number(d.dailyCap));
    } catch {
      setAiServer({ configured: null, loading: false });
    }
    try {
      if (!authToken) return;
      const r = await fetch('/api/public/studio-ai/usage', { cache: 'no-store', headers: { Authorization: `Bearer ${authToken}` } });
      const d = await r.json().catch(() => null);
      if (d?.ok && Number.isFinite(Number(d?.used))) setAiUsed(Number(d.used));
      if (Number.isFinite(Number(d?.dailyCap))) setAiDailyCap(Number(d.dailyCap));
    } catch { /* usage opsional */ }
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
  // (NexaBot per scene, gabung via ffmpeg) yang sama.
  const MAKS_NARASI_BEBAS = 2000;
  const [omniMode, setOmniMode] = useState<'topik' | 'narasi' | 'dracin'>('topik');
  const [omniNarasi, setOmniNarasi] = useState('');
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
  // === Mode Dracin: drama Cina versi Indonesia. Judul dipilih dari 5 ide
  // Gemini, karakter disimpan sebagai Character Bible (persist localStorage)
  // supaya episode berikutnya memakai tokoh yang sama persis.
  const [dracinTrope, setDracinTrope] = useState('');
  const [dracinIdeJudul, setDracinIdeJudul] = useState<Array<{ judul: string; logline: string; alasan: string }>>([]);
  const [loadingDracinJudul, setLoadingDracinJudul] = useState(false);
  const [dracinJudulTerkunci, setDracinJudulTerkunci] = useState<boolean>(() => {
    try {
      const bible = parseDracinBible(JSON.parse(localStorage.getItem(DRACIN_BIBLE_KEY) || 'null'));
      return !!bible?.judul.trim();
    } catch {
      return false;
    }
  });
  const [dracinBible, setDracinBible] = useState<DracinBible>(() => {
    try {
      const bible = parseDracinBible(JSON.parse(localStorage.getItem(DRACIN_BIBLE_KEY) || 'null'));
      if (bible) return bible;
    } catch {}
    try {
      const tersimpan = localStorage.getItem('arkxHealthNarasiVoice');
      return buatBibleDracinKosong(isNarasiVoiceId(tersimpan) ? tersimpan : DEFAULT_NARASI_VOICE);
    } catch {
      return buatBibleDracinKosong();
    }
  });
  // Simpan bible setiap kali berubah dan strukturnya utuh (judul boleh
  // kosong — judul bisa dipilih lagi nanti; tokoh yang valid tetap tersimpan).
  useEffect(() => {
    try { localStorage.setItem(DRACIN_BIBLE_KEY, JSON.stringify(dracinBible)); } catch {}
  }, [dracinBible]);
  const [dracinTampilkanMasalah, setDracinTampilkanMasalah] = useState(false);
  const dracinMasalah = validasiDracinBible(dracinBible).masalah;
  // Tokoh Otomatis: Gemini mengisi bible dari judul (prefill, tetap bisa
  // diedit). Tombol acak-ulang memakai konfirmasi dua langkah bila tokoh
  // sudah terisi, supaya tidak menimpa input user diam-diam.
  const [loadingDracinTokoh, setLoadingDracinTokoh] = useState(false);
  const [dracinTokohOtomatisPesan, setDracinTokohOtomatisPesan] = useState('');
  const [dracinKonfirmasiGantiTokoh, setDracinKonfirmasiGantiTokoh] = useState(false);
  // Nama tokoh saat mulai diedit (dicatat di onFocus) — dipakai di onBlur
  // untuk merambatkan ganti nama ke scene + riwayat episode.
  const dracinNamaAwalEditRef = useRef<Record<number, string>>({});
  const ubahTokohDracin = (index: number, field: keyof DracinTokoh, value: string) => {
    setDracinKonfirmasiGantiTokoh(false);
    // Gender diubah: bila suara tokoh lama tidak cocok gender baru,
    // suaranya diganti otomatis ke suara gender baru yang belum dipakai
    // (cewek = suara cewek, cowok = suara cowok) — jangan biarkan tokoh
    // cowok bersuara cewek hanya karena gendernya diganti manual.
    if (field === 'gender') {
      const genderBaru = value === 'perempuan' || value === 'laki-laki' ? value : null;
      if (!genderBaru) return;
      const tokohLama = dracinBible.tokoh[index];
      if (!tokohLama || tokohLama.gender === genderBaru) return;
      const dipakai = [dracinBible.narator, ...dracinBible.tokoh.filter((_, i) => i !== index).map((t) => t.suara)];
      const suaraBaru = genderSuaraDracin(tokohLama.suara) === genderBaru
        ? tokohLama.suara
        : suaraDracinUntukGender(genderBaru, dipakai);
      setDracinBible((prev) => ({
        ...prev,
        tokoh: prev.tokoh.map((t, i) => (i === index ? { ...t, gender: genderBaru, suara: suaraBaru } : t)),
      }));
      if (suaraBaru !== tokohLama.suara) {
        setDracinTokohOtomatisPesan(`Gender Tokoh ${index + 1} diubah ke ${genderBaru} — suaranya diganti ke ${suaraBaru} supaya sesuai gender.`);
      }
      return;
    }
    setDracinBible((prev) => ({
      ...prev,
      tokoh: prev.tokoh.map((t, i) => (i === index ? { ...t, [field]: field === 'suara' ? (isNarasiVoiceId(value) ? value : t.suara) : value } : t)),
    }));
  };
  const mulaiEditNamaTokohDracin = (index: number) => {
    dracinNamaAwalEditRef.current = { ...dracinNamaAwalEditRef.current, [index]: dracinBible.tokoh[index]?.nama || '' };
  };
  /**
   * Ganti nama selesai (onBlur): nama baru harus valid — kosong/duplikat/
   * "Narator" ditolak dengan pesan jelas (nilai ketikan tetap tampil, tidak
   * dibatalkan diam-diam). Bila valid, nama lama diganti di mana-mana:
   * scene yang tampil, riwayat episode (bible + ringkasan + cliffhanger),
   * kunci suara batch yang terkunci, dan caption lama dibuang (stale).
   * Scene berikutnya otomatis memakai nama baru karena bible adalah
   * sumber kebenaran untuk prompt Gemini dan video_prompt.
   */
  const selesaikanGantiNamaTokohDracin = (index: number) => {
    const namaLama = dracinNamaAwalEditRef.current[index] || '';
    const namaBaru = (dracinBible.tokoh[index]?.nama || '').trim();
    if (!namaLama || !namaBaru || namaLama.toLowerCase() === namaBaru.toLowerCase()) return;
    const galat = validasiNamaTokohDracin(dracinBible, index, namaBaru);
    if (galat) {
      setAppError(galat);
      setDracinTampilkanMasalah(true);
      return;
    }
    if (omniScenesSource === 'dracin') {
      setOmniScenes((prev) => prev.map((s) => gantiNamaTokohDiScene(s, namaLama, namaBaru)));
    }
    if (dracinHistory) {
      simpanDracinHistory(gantiNamaTokohDiHistory(dracinHistory, namaLama, namaBaru));
    }
    if (dracinBatchVoicesRef.current && dracinBatchVoicesRef.current.perTokoh[namaLama]) {
      const { [namaLama]: suaraLama, ...sisa } = dracinBatchVoicesRef.current.perTokoh;
      dracinBatchVoicesRef.current = { ...dracinBatchVoicesRef.current, perTokoh: { ...sisa, [namaBaru]: suaraLama } };
    }
    setOmniCaption(null);
    setAppError('');
  };
  const tambahTokohDracin = () => {
    setDracinBible((prev) => {
      if (prev.tokoh.length >= MAKS_TOKOH_DRACIN) return prev;
      const dipakai = [prev.narator, ...prev.tokoh.map((t) => t.suara)];
      return { ...prev, tokoh: [...prev.tokoh, buatTokohDracinKosong(cariSuaraDracinBelumDipakai(dipakai))] };
    });
  };
  const hapusTokohDracin = (index: number) => {
    setDracinBible((prev) => {
      if (prev.tokoh.length <= MIN_TOKOH_DRACIN) return prev;
      return { ...prev, tokoh: prev.tokoh.filter((_, i) => i !== index) };
    });
  };
  const pilihDracinJudul = (ide: { judul: string; logline: string; alasan: string }) => {
    const bibleBaru: DracinBible = { ...dracinBible, judul: ide.judul.trim(), logline: ide.logline.trim() };
    setDracinBible(bibleBaru);
    setDracinJudulTerkunci(true);
    setDracinTampilkanMasalah(false);
    // Tokoh Otomatis: bila user belum isi tokoh apa pun, langsung isi dari
    // judul yang dipilih. Bila sudah ada input manual, JANGAN timpa — user
    // bisa tekan "Isi Tokoh Otomatis" sendiri (dengan konfirmasi).
    if (!tokohDracinTerisi(dracinBible)) {
      void generateDracinTokoh(bibleBaru);
    }
  };
  // Riwayat episode Dracin (persist localStorage, key terpisah dari bible).
  const [dracinHistory, setDracinHistory] = useState<DracinHistory | null>(() => {
    try {
      return parseDracinHistory(JSON.parse(localStorage.getItem(DRACIN_HISTORY_KEY) || 'null'));
    } catch {
      return null;
    }
  });
  const [dracinEpisode, setDracinEpisode] = useState<number>(() => {
    try {
      const history = parseDracinHistory(JSON.parse(localStorage.getItem(DRACIN_HISTORY_KEY) || 'null'));
      return history ? history.episode.length : 1;
    } catch {
      return 1;
    }
  });
  const [dracinArahLanjutan, setDracinArahLanjutan] = useState('');
  const [loadingDracinContinue, setLoadingDracinContinue] = useState(false);
  // Auto-lanjut episode: toggle "Lanjutkan cerita ke Episode N+1 otomatis".
  // Satu nyala toggle = maksimal 1 episode lanjutan otomatis. Penanda di
  // bawah mengingat episode berapa yang sudah di-auto, supaya toggle yang
  // sama tidak menembak berantai (Ep 2 lalu Ep 3 tanpa henti) — episode
  // berikutnya selalu butuh aksi user lagi (nyalakan toggle / tekan tombol).
  const [dracinAutoLanjut, setDracinAutoLanjut] = useState(false);
  const dracinAutoLanjutUntukRef = useRef<number | null>(null);
  // Episode terakhir boleh dilanjut hanya bila punya ringkasan +
  // cliffhanger yang tersimpan — tanpa itu continue tidak tahu cerita
  // harus nyambung dari mana.
  const dracinEpisodeTerakhir = dracinHistory?.episode[dracinHistory.episode.length - 1];
  const dracinBisaLanjut = Boolean(dracinEpisodeTerakhir?.ringkasan?.trim() && dracinEpisodeTerakhir?.cliffhanger?.trim());
  const [dracinSeriBaruPakaiBible, setDracinSeriBaruPakaiBible] = useState(false);
  // Masuk mode Dracin pertama kali: default 6 scene (90 detik) + gaya
  // Dracin Sinematik — hanya bila gaya masih default, jangan menimpa
  // pilihan gaya yang sudah dipilih user secara eksplisit.
  const dracinSudahPernahMasukRef = useRef(false);
  const pilihModeDracin = () => {
    setOmniMode('dracin');
    if (!dracinSudahPernahMasukRef.current) {
      dracinSudahPernahMasukRef.current = true;
      setOmniSceneCount(6);
      setGlobalPromptStyle((gaya) => (gaya === 'Microscopic 3D Pixar-style' ? GAYA_DRACIN : gaya));
    }
  };
  // Suara Dracin dikunci saat batch dimulai (tiap tokoh; narator hanya
  // tersimpan untuk kompatibilitas, tidak dipakai sebagai suara scene
  // Dracin — dialog memakai suara tokoh yang berbicara), analog
  // omniBatchVoiceRef — retry scene gagal memakai suara yang sama.
  const dracinBatchVoicesRef = useRef<{ narator: NarasiVoiceId; perTokoh: Record<string, NarasiVoiceId> } | null>(null);
  const simpanDracinHistory = (history: DracinHistory | null) => {
    setDracinHistory(history);
    try {
      if (history) localStorage.setItem(DRACIN_HISTORY_KEY, JSON.stringify(history));
      else localStorage.removeItem(DRACIN_HISTORY_KEY);
    } catch {}
  };
  const mulaiSeriDracinBaru = () => {
    // Ganti judul = seri baru: judul + riwayat dikosongkan. Bible boleh
    // dipakai ulang hanya bila checkbox dicentang; bila tidak, tokoh juga
    // direset. localStorage riwayat dihapus lewat simpanDracinHistory(null).
    const bibleBaru = dracinSeriBaruPakaiBible
      ? { ...dracinBible, judul: '', logline: '', trope: '' }
      : buatBibleDracinKosong(dracinBible.narator);
    setDracinBible(bibleBaru);
    setDracinJudulTerkunci(false);
    setDracinIdeJudul([]);
    setDracinTrope('');
    simpanDracinHistory(null);
    setDracinEpisode(1);
    setDracinArahLanjutan('');
    setDracinAutoLanjut(false);
    dracinAutoLanjutUntukRef.current = null;
    setDracinSeriBaruPakaiBible(false);
    setDracinTampilkanMasalah(false);
    setDracinTokohOtomatisPesan('');
    setDracinKonfirmasiGantiTokoh(false);
    clearOmniScenes();
    clearOmniBatch();
    clearOmniVideo();
    setOmniCaption(null);
    setOmniTema('');
  };
  const [omniScenes, setOmniScenes] = useState<{ scene: number; role: string; speaker?: string; voice?: NarasiVoiceId; voiceover: string; visual: string; video_prompt: string }[]>([]);
  // Sumber scene yang sedang tampil. Ini penting bila user berpindah tab mode
  // setelah scene dibuat: perlakuan suara mengikuti asal scene, bukan tab aktif.
  const [omniScenesSource, setOmniScenesSource] = useState<'topik' | 'narasi' | 'dracin' | null>(null);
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
  interface OmniBatchScene { scene: number; role: string; status: 'idle' | 'running' | 'done' | 'error'; url?: string; jobId?: string; error?: string }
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
    // Reset tampilan Dracin (bible + riwayat di localStorage sengaja persist).
    setDracinIdeJudul([]);
    setDracinTrope('');
    setDracinArahLanjutan('');
    setDracinEpisode(1);
    setDracinTampilkanMasalah(false);
    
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

  // Model tercepat yang masih aktif. Kalau model utama sibuk (503), kena limit
  // sementara (429), atau sudah dipensiunkan Google (404), permintaan otomatis
  // pindah ke model berikutnya supaya narasi/prompt tidak gagal total.
  const MODEL_CADANGAN = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash', 'gemini-flash-latest'];

  // Model 2.5/3.x "berpikir" dulu sebelum menjawab; itu yang membuat permintaan
  // JSON kecil terasa lama. Setting-nya beda per generasi.
  const thinkingConfigUntuk = (model: string) => {
    if (/^gemini-3/i.test(model)) return { thinkingLevel: 'low' };
    if (/2\.5/i.test(model) && !/pro/i.test(model)) return { thinkingBudget: 128 };
    return null;
  };

  // Panggilan Gemini lewat relay server (/api/public/studio-ai) — kuncinya disimpan
  // admin di app_settings, member Pro/Unlimited/admin boleh memakainya, dengan batas
  // harian per member. Browser tidak pernah memegang kunci Gemini.
  // Relay juga melakukan fallback 404/429 ke model cadangan server-side; percobaan
  // di bawah tetap dipertahankan untuk kegagalan jaringan/validasi skema.
  const callGeminiAPI = async (prompt: string, systemInstruction: string, schema: any, mediaData?: { mimeType: string, data: string }) => {
    const modelDiminta = aiModel.trim() || 'gemini-3.1-flash-lite';
    if (!/^[a-zA-Z0-9._-]+$/.test(modelDiminta)) throw new Error('Nama model Gemini tidak valid.');
    const daftarModel = [...new Set([modelDiminta, ...MODEL_CADANGAN])];

    if (!authToken) {
      setAiSettingsOpen(true);
      throw new Error('Sesi login tidak dikenali — login ulang lalu coba lagi.');
    }

    const parts: any[] = [{ text: prompt }];
    if (mediaData) {
      parts.push({ inlineData: { mimeType: mediaData.mimeType, data: mediaData.data } });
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
            signal: AbortSignal.timeout(40000),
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
              setAiCallInfo({ status: 'ok', model, ms: Date.now() - mulai, dicoba: [...dicoba] });
              setAiUsed((u) => (u == null ? u : u + 1));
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

    setAiCallInfo({ status: 'error', model: modelTerakhir, ms: Date.now() - mulai, pesan: pesanTerakhir, dicoba: [...dicoba] });

    if (/Pro \/ Unlimited/i.test(pesanTerakhir)) {
      throw new Error('Fitur ini memakai kunci Gemini server dan hanya tersedia untuk member Pro / Unlimited. Upgrade ke Pro dulu agar bisa generate.');
    }
    if (/studio_gemini_key|Kunci Gemini server belum diisi/i.test(pesanTerakhir)) {
      setAiSettingsOpen(true);
      throw new Error('Kunci Gemini server belum diisi admin. Hubungi admin untuk mengisi "studio_gemini_key" di System Settings → AI Studio (Gemini).');
    }
    if (/Batas AI Studio hari ini tercapai/i.test(pesanTerakhir)) {
      throw new Error(pesanTerakhir);
    }
    if (/Sesi login tidak dikenali/i.test(pesanTerakhir)) {
      setAiSettingsOpen(true);
      throw new Error('Sesi login tidak dikenali — login ulang lalu coba lagi.');
    }
    if (/quota|billing|prepayment/i.test(pesanTerakhir)) {
      throw new Error('Limit API Gemini Anda sedang penuh. Tunggu beberapa menit lalu coba lagi.');
    }
    throw new Error(`Narasi/prompt gagal dibuat: ${pesanTerakhir || 'semua model Gemini tidak merespons.'} Coba lagi sebentar lagi.`);
  };

  const handleApiError = (error: any, defaultMessage: string) => {
    const errorMessage = error?.message || defaultMessage;
    setAppError(errorMessage.toLowerCase().includes('quota') ? "⚠️ Limit API Gemini Anda telah tercapai." : `❌ ${errorMessage}`);
    setTimeout(() => setAppError(''), 8000);
  };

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
      setAppError('Login dulu untuk membuat video dengan saldo NexaBot.');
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
      setAppError('Login dulu untuk membuat video dengan saldo NexaBot.');
      setLoadingOmni(false);
      return;
    }
    const admin = authUser?.role === 'admin';
    let tiketPotong: number | null = null;
    let jobTerakhir = '';
    // Daftarkan sebagai task berjalan: KeepAliveRoutes tidak akan membuang tab
    // ini saat user pindah menu, dan header menampilkan progresnya. Task ini
    // ephemeral (poll NexaBot tidak bisa dilanjutkan setelah reload).
    const taskId = startGenerationTask({
      page: 'arkx-health',
      model: 'Omni Flash 1.2',
      prompt: omniIdea.trim(),
      provider: 'nexabot',
    });
    try {
      // 1/3 — potong saldo NexaBot (gratis untuk admin / paket Unlimited).
      if (!admin) {
        setOmniStatus('Memotong saldo NexaBot...');
        const potong = await chargeNexabotWallet(token, 't2v');
        tiketPotong = potong.usageId ?? null;
        if (!potong.unlimited && potong.deducted > 0) {
          setOmniStatus(`Saldo NexaBot terpotong ${new Intl.NumberFormat('id-ID').format(potong.deducted)}.`);
        }
      }

      // 2/3 — submit + poll + simpan hasil, semuanya lewat relay NexaBot.
      const url = await runNexabotJobWithSessionFallback<string>(
        async (auth, via) => {
          setOmniStatus(`Mengirim permintaan video ke NexaBot (${via})...`);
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
                setOmniStatus(`Server NexaBot sedang dibatasi upstream — menunggu ${waitSeconds}s lalu submit otomatis...`);
              }
            }
          );
          if (!submit.ok || !submit.jobId) throw new Error(submit.error || 'NexaBot gagal membuat job video.');
          jobTerakhir = submit.jobId;

          setOmniStatus('Video sedang dibuat NexaBot (biasanya 1-3 menit)...');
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

          // 3/3 — simpan permanen di server; fallback ke URL unduhan NexaBot.
          setOmniStatus('Menyimpan video ke server...');
          const saved = await saveNexabotResult(submit.jobId, auth, `arkx-health-${submit.jobId}.mp4`);
          if (saved.ok && saved.url) return saved.url;

          const unduh = await downloadNexabotResult(submit.jobId, auth);
          if (!unduh.ok || !unduh.url) throw new Error(unduh.error || 'Hasil video NexaBot tidak bisa diunduh.');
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
        if (sisa !== null) catatanRefund = ' Saldo NexaBot yang terpotong sudah dikembalikan.';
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
  // Setiap scene memotong saldo NexaBot sendiri (Rp 150/video, gratis untuk
  // admin/Unlimited) dan di-refund otomatis bila gagal.
  // ============================================================================
  const generateOmniBatch = () => {
    if (loadingOmniBatch || loadingOmni || loadingScenes) return;
    if (omniScenes.length === 0) return;
    setAppError('');
    if (!authToken) {
      setAppError('Login dulu untuk membuat video dengan saldo NexaBot.');
      return;
    }
    setOmniConfirmMode('batch');
    setOmniConfirmOpen(true);
  };

  // Satu job video dari sebuah prompt scene (charge → submit → poll → save).
  // Mengurus saldonya sendiri: di-refund bila gagal.
  const runOmniBatchScene = async (videoPrompt: string, onStatus: (msg: string) => void, karakterMedia?: string): Promise<{ url: string; jobId: string }> => {
    const token = authToken;
    if (!token) throw new Error('Login dulu untuk membuat video dengan saldo NexaBot.');
    const admin = authUser?.role === 'admin';
    let tiketPotong: number | null = null;
    let jobTerakhir = '';
    try {
      if (!admin) {
        onStatus('Memotong saldo NexaBot…');
        const potong = await chargeNexabotWallet(token, karakterMedia ? 'i2v' : 't2v');
        tiketPotong = potong.usageId ?? null;
      }
      const url = await runNexabotJobWithSessionFallback<string>(
        async (auth, via) => {
          onStatus(`Mengirim prompt scene ke NexaBot (${via})…`);
          const submit = await runWithNexabotThrottleRetry(
            () =>
              submitNexabot(
                {
                  // Ada foto karakter → i2v ingredient agar karakter sama di
                  // semua scene (Omni Lama tidak mendukung i2v, jadi jalur
                  // karakter selalu Omni Flash).
                  mode: karakterMedia ? 'i2v' : 't2v',
                  prompt: videoPrompt,
                  // Upstream: ratio 1 = 16:9, 2 = 9:16.
                  ratio: omniAspectRatio === '9:16' ? 2 : 1,
                  resolution: 720,
                  duration: 15,
                  ...(karakterMedia ? { media: [karakterMedia] } : {}),
                  ...(!karakterMedia && omniBatchModel === 'omni_lama' ? { model: 'omni_lama' } : {})
                },
                auth,
                {
                  onRetry: ({ status, delayMs, message }) => {
                    onStatus(`${message}${status ? ` (HTTP ${status})` : ''} — submit diulang dalam ${Math.ceil(delayMs / 1000)}s…`);
                  }
                }
              ),
            {
              onThrottle: (waitSeconds) => onStatus(`Server NexaBot dibatasi upstream — menunggu ${waitSeconds}s lalu submit otomatis…`),
            }
          );
          if (!submit.ok || !submit.jobId) throw new Error(submit.error || 'NexaBot gagal membuat job video.');
          jobTerakhir = submit.jobId;

          onStatus('Video sedang dibuat NexaBot (biasanya 1-3 menit)…');
          await pollNexabotJob(
            submit.jobId,
            auth,
            (msg) => onStatus(msg),
            {
              onRetry: ({ status, delayMs, message }) => {
                onStatus(`${message}${status ? ` (HTTP ${status})` : ''} — coba lagi dalam ${Math.ceil(delayMs / 1000)}s…`);
              }
            }
          );

          onStatus('Menyimpan video ke server…');
          const saved = await saveNexabotResult(submit.jobId, auth, `arkx-health-${submit.jobId}.mp4`);
          if (saved.ok && saved.url) return saved.url;

          const unduh = await downloadNexabotResult(submit.jobId, auth);
          if (!unduh.ok || !unduh.url) throw new Error(unduh.error || 'Hasil video NexaBot tidak bisa diunduh.');
          return unduh.url;
        },
        {
          master: true,
          ticket: tiketPotong,
          hooks: {
            log: (msg, level) => console.log('[arkx-health/batch]', level || 'info', msg),
            notify: () => {}
          }
        }
      );
      return { url, jobId: jobTerakhir };
    } catch (error: any) {
      if (tiketPotong != null && !admin) await refundNexabotWallet(token, tiketPotong).catch(() => null);
      throw error;
    }
  };

  const mergeBatchVideos = async (urls: string[]) => {
    if (urls.length < 2) return;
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
Tema: ${omniScenesSource === 'dracin' ? `Ep ${dracinEpisode} - ${omniTema || 'Dracin'}` : (omniTema || 'umum')}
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

  // Loop berurutan atas index scene yang diminta; gabung otomatis bila SEMUA
  // scene berhasil (termasuk hasil retry). State di-update papan ke papan.
  //
  // Voice-over TTS disiapkan SEBELUM video dibuat. Jadi bila TTS gagal,
  // saldo video belum terpotong.
  // - Narasi Bebas: /api/tts (Gemini) dengan voice + delivery natural yang
  //   sama untuk semua scene.
  // - Dracin: NexaBot TTS (mode 'tts', suara tokoh yang berbicara) lewat
  //   buatVoiceoverDracinNexabot — kuota Google TIDAK dipakai untuk voice
  //   over Dracin; Gemini hanya untuk skrip/prompt/tokoh. TIDAK ADA
  //   fallback ke /api/tts bila NexaBot gagal: scene gagal dengan pesan
  //   jelas dan saldo TTS-nya dikembalikan. Biaya: 1 potongan saldo
  //   NexaBot per scene (gratis bila Unlimited/admin), di luar potongan
  //   video per scene.
  const runOmniBatchLoop = async (indexes: number[], base: OmniBatchScene[]) => {
    const total = omniScenes.length;
    const next = base.map(b => ({ ...b }));
    const pakaiSuaraTetap = omniScenesSource === 'narasi' || omniScenesSource === 'dracin';
    // Suara tetap hanya untuk mode narasi. Dracin itu drama dialog — tiap
    // scene memakai suara tokoh yang berbicara, narator TIDAK dipakai
    // sebagai suara scene (suara narator di bible hanya tersimpan untuk
    // kompatibilitas). omniBatchVoice sengaja dibiarkan null di mode
    // Dracin supaya UI tidak menampilkan "Suara narator tetap".
    const voiceTetap = omniScenesSource === 'narasi'
      ? (omniBatchVoiceRef.current || omniNarasiVoice)
      : null;
    if (voiceTetap) {
      omniBatchVoiceRef.current = voiceTetap;
      setOmniBatchVoice(voiceTetap);
    }
    // Suara per scene: narasi = satu voice tetap; dracin = suara pembicara
    // (tokoh yang berbicara). Bila pembicara tidak dikenal, jatuh ke suara
    // tokoh pertama — tidak pernah ke suara narator.
    const suaraUntukSceneBatch = (scene: { speaker?: string; voice?: NarasiVoiceId }): NarasiVoiceId => {
      if (omniScenesSource !== 'dracin') return voiceTetap as NarasiVoiceId;
      if (scene.voice && isNarasiVoiceId(scene.voice)) return scene.voice;
      const terkunci = dracinBatchVoicesRef.current;
      if (terkunci) {
        const nama = String(scene.speaker || '').trim();
        if (nama && nama !== 'Narator' && terkunci.perTokoh[nama]) return terkunci.perTokoh[nama];
        return dracinBible.tokoh[0]?.suara ?? suaraUntukSpeakerDracin(dracinBible, scene.speaker);
      }
      return suaraUntukSpeakerDracin(dracinBible, scene.speaker);
    };
    const audioScene = new Map<number, File>();
    // Foto karakter disiapkan (kompres + base64) sekali sebelum scene pertama
    // dipotong saldonya; gagal di sini = belum ada potongan.
    let karakterMedia: string | undefined;
    if (pakaiSuaraTetap && omniKarakterFoto) {
      try {
        if (omniKarakterMediaRef.current?.file === omniKarakterFoto) {
          karakterMedia = omniKarakterMediaRef.current.dataUri;
        } else {
          setOmniBatchStatus('Menyiapkan foto karakter referensi…');
          // fileToBase64 lokal membuang prefix data URI; media NexaBot butuh data URI utuh.
          karakterMedia = `data:image/jpeg;base64,${await fileToBase64(await compressForApi(omniKarakterFoto))}`;
          omniKarakterMediaRef.current = { file: omniKarakterFoto, dataUri: karakterMedia };
        }
      } catch (e: any) {
        setAppError(`Foto karakter gagal disiapkan (${e?.message || e}). Hapus foto karakter atau coba foto lain.`);
        setLoadingOmniBatch(false);
        return;
      }
    }
    const taskId = startGenerationTask({
      page: 'arkx-health',
      model: 'Omni Flash 1.2 (video per scene)',
      prompt: pakaiSuaraTetap ? (omniTema || omniNarasi.trim().slice(0, 200)) : omniIdea.trim(),
      provider: 'nexabot',
    });
    try {
      if (pakaiSuaraTetap) {
        for (const i of indexes) {
          const scene = omniScenes[i];
          if (!scene) continue;
          next[i] = { ...next[i], status: 'running', error: undefined };
          setOmniBatch([...next]);
          const voiceScene = suaraUntukSceneBatch(scene);
          const dracin = omniScenesSource === 'dracin';
          setOmniBatchStatus(`Scene ${i + 1}/${total}: menyiapkan suara ${dracin ? `tokoh (${voiceScene}, NexaBot)` : `narator tetap (${voiceScene})`}, natural…`);
          try {
            // Dracin: voice over lewat NexaBot TTS (saldo NexaBot, bukan
            // kuota Google). Narasi Bebas: tetap /api/tts (Gemini).
            // Gender tokoh diteruskan supaya suara yang tidak cocok
            // gender diganti SEBELUM charge (lihat dracinTts.ts).
            const tokohScene = dracin
              ? dracinBible.tokoh.find((t) => t.nama.trim().toLowerCase() === String(scene.speaker || '').trim().toLowerCase())
              : undefined;
            audioScene.set(i, dracin
              ? await buatVoiceoverDracinNexabot(
                scene.voiceover,
                voiceScene,
                authToken ?? '',
                authUser?.role === 'admin',
                {},
                (m) => setOmniBatchStatus(`Scene ${i + 1}/${total}: ${m}`),
                tokohScene ? tebakGenderTokohDracin(tokohScene) : null,
              )
              : await buatVoiceoverNarasi(scene.voiceover, voiceScene));
            next[i] = { ...next[i], status: 'idle', error: undefined };
          } catch (e: any) {
            next[i] = {
              ...next[i],
              status: 'error',
              error: e?.message || (dracin ? 'Voice over NexaBot gagal dibuat.' : 'Voice-over tetap gagal dibuat.'),
            };
          }
          setOmniBatch([...next]);
        }
      }

      for (const i of indexes) {
        const scene = omniScenes[i];
        if (!scene) continue;
        if (pakaiSuaraTetap && !audioScene.has(i)) continue;
        next[i] = { ...next[i], status: 'running', error: undefined };
        setOmniBatch([...next]);
        try {
          // Dracin: prompt video dibangun ulang dari dialog FINAL scene
          // ini (perbaikan dialog PR #76 bisa mengubah voiceover setelah
          // scene dibuat) — nama pembicara + teks dialog lengkap + arahan
          // lip sync dilempar ke NexaBot Omni Flash 1.2. Narasi Bebas
          // tetap video bisu + narator ditempel terpisah.
          const tokohBatch = omniScenesSource === 'dracin'
            ? dracinBible.tokoh.find((t) => t.nama.trim().toLowerCase() === String(scene.speaker || '').trim().toLowerCase())
            : undefined;
          const promptDasar = pakaiSuaraTetap
            ? omniScenesSource === 'dracin'
              ? susunPromptVideoDracin(scene.video_prompt, scene.speaker || '', scene.voiceover, tokohBatch ? tebakGenderTokohDracin(tokohBatch) : null)
              : susunPromptVideoNarasiBebas(scene.video_prompt)
            : buildOmniVideoPromptWithVoice(scene.video_prompt, scene.voiceover);
          const promptVideo = karakterMedia ? pastikanKarakterKonsisten(promptDasar) : promptDasar;
          // Dracin: bible ditempel verbatim ke tiap prompt (idempoten — bila
          // sudah ditempel saat scene dibuat, tidak dobel).
          const promptVideoDracin = omniScenesSource === 'dracin'
            ? tempelBibleKePromptVideo(promptVideo, susunBibleTeks(dracinBible))
            : promptVideo;
          const hasil = await runOmniBatchScene(
            promptVideoDracin,
            (m) => setOmniBatchStatus(`Scene ${i + 1}/${total}: ${m}`),
            karakterMedia,
          );
          let url = hasil.url;
          if (pakaiSuaraTetap) {
            setOmniBatchStatus(`Scene ${i + 1}/${total}: menempel suara ${omniScenesSource === 'dracin' ? 'tokoh' : 'narator tetap'}…`);
            try {
              const berkasVideo = await fetchVideoFile(url, `scene_${i + 1}.mp4`);
              const berkasBersuara = await replaceVideoAudioFFmpeg(
                berkasVideo,
                audioScene.get(i) as File,
                15,
                (m) => setOmniBatchStatus(`Scene ${i + 1}/${total}: ${m}`),
                {
                  // Dracin: subtitle TIDAK PERNAH dibakar (Isabella,
                  // 2026-12-08 — subtitle diedit manual sendiri). Narasi
                  // Bebas tetap memakai teks voiceover bila checkbox aktif.
                  ...(omniSubtitle && omniScenesSource !== 'dracin' ? { subtitleText: potongVoiceoverOmni(scene.voiceover) } : {}),
                  ...(omniMusik ? { musicFile: omniMusik, musicVolume: omniMusikVolume / 100 } : {}),
                  // Mitigasi lip sync opsi A (Dracin saja): audio yang
                  // lebih pendek dari 15 detik diperlambat ringan (maks
                  // 15%) supaya mengisi scene, bukan berhenti lalu
                  // hening panjang. BUKAN lip sync sungguhan.
                  ...(omniScenesSource === 'dracin' ? { renggangkanSuara: true } : {}),
                },
              );
              const urlBersuara = URL.createObjectURL(berkasBersuara);
              omniBatchObjectUrlsRef.current.add(urlBersuara);
              lupakanObjectUrlBatch(next[i].url);
              url = urlBersuara;
            } catch (e: any) {
              // Video berbayar sudah jadi dan tersimpan; jangan buang hasilnya
              // hanya karena mux lokal gagal. Beri tahu user apa adanya.
              setAppError(`Video scene ${i + 1} berhasil dibuat, tetapi suara ${omniScenesSource === 'dracin' ? 'tokoh' : 'narator tetap'} gagal ditempel (${e?.message || e}). Hasil scene itu masih memakai audio bawaan video.`);
            }
          }
          next[i] = { ...next[i], status: 'done', url, jobId: hasil.jobId, error: undefined };
        } catch (e: any) {
          next[i] = { ...next[i], status: 'error', error: e?.message || 'Gagal membuat video.' };
        }
        setOmniBatch([...next]);
      }
      const doneUrls = next.filter(b => b.status === 'done' && b.url).map(b => b.url as string);
      if (doneUrls.length === total && total >= 2) {
        await mergeBatchVideos(doneUrls);
      } else if (doneUrls.length === total) {
        setOmniBatchStatus('Scene selesai — unduh hasilnya di bawah.');
      } else {
        setOmniBatchStatus(`${doneUrls.length}/${total} scene berhasil. Ulangi scene yang gagal, atau gabungkan ${doneUrls.length} scene yang jadi (minimal 2).`);
      }
    } finally {
      removeActiveTask(taskId);
      setLoadingOmniBatch(false);
    }
  };

  const confirmOmniBatch = async () => {
    if (loadingOmniBatch) return;
    setOmniConfirmOpen(false);
    setLoadingOmniBatch(true);
    setAppError('');
    clearOmniMerged();
    omniBatchObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    omniBatchObjectUrlsRef.current.clear();
    // Suara batch: narasi = suara narator tetap; Dracin = null (tiap scene
    // memakai suara tokoh yang berbicara, narator tidak dipakai).
    const voiceBatch = omniScenesSource === 'narasi'
      ? omniNarasiVoice
      : null;
    omniBatchVoiceRef.current = voiceBatch;
    setOmniBatchVoice(voiceBatch);
    // Dracin: kunci semua suara (narator tersimpan untuk kompatibilitas +
    // tiap tokoh) saat batch dimulai. Suara narator tidak dipakai sebagai
    // suara scene — lihat suaraUntukSceneBatch.
    dracinBatchVoicesRef.current = omniScenesSource === 'dracin'
      ? {
          narator: dracinBible.narator,
          perTokoh: Object.fromEntries(dracinBible.tokoh.map((t) => [t.nama, t.suara])),
        }
      : null;
    setOmniBatch(omniScenes.map((s) => ({ scene: s.scene, role: s.role, status: 'idle' as const })));
    const base = omniScenes.map((s) => ({ scene: s.scene, role: s.role, status: 'idle' as const }));
    await runOmniBatchLoop(omniScenes.map((_, i) => i), base);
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

  const retryFailedScenes = async () => {
    if (loadingOmniBatch) return;
    const failedIdx = omniBatch.map((b, i) => (b.status === 'error' ? i : -1)).filter((i) => i >= 0);
    if (failedIdx.length === 0) return;
    setLoadingOmniBatch(true);
    setAppError('');
    await runOmniBatchLoop(failedIdx, omniBatch);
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
  // NexaBot → gabung ffmpeg). Gaya animasi yang dipilih dijamin masuk ke
  // video_prompt tiap scene (ditambahkan bila Gemini lupa menyebutkannya).
  //
  // Gaya "Remotion Motion Graphics": aturan motion-design dari skill Remotion
  // (custom-skills/remotion-motion-graphics) diterjemahkan menjadi arahan
  // prompt untuk NexaBot — BUKAN render Remotion sungguhan. Remotion adalah
  // renderer berbasis kode (komposisi React frame-by-frame); membangun
  // pipeline render server-side-nya adalah pekerjaan besar yang terpisah.
  // Video di sini tetap di-generate lewat NexaBot; yang diambil dari skill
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

  // === Mode Dracin: drama Cina versi Indonesia ===
  // Gaya "Dracin Sinematik": tampilan film live-action sinematik dengan
  // framing khas drama Cina (C-drama) — close-up intim untuk momen emosional,
  // two-shot untuk konfrontasi. Era/kostum TIDAK di-hardcode di sini; era
  // mengikuti trope/judul/bible (modern, kekaisaran, dll).
  const DRACIN_SINEMATIK_DIRECTION = 'Chinese drama (C-drama) pacing and framing: intimate close-ups for emotional beats, slow push-in on the female lead\'s reaction, over-the-shoulder two-shots for confrontations, warm evening / luxury interior or modern city lighting depending on the scene, elegant wardrobe continuity; the same leads in every scene. ' + SINEMATIK_REALISTIS_DIRECTION;

  // Petakan hasil JSON Gemini menjadi scene Dracin (potong voiceover, kunci
  // role, tempel gaya + bible + tanpa-suara). Dracin itu drama dialog:
  // tiap scene WAJIB dibicarakan nama tokoh dari bible — tidak ada
  // 'Narator' — dan pembicara bergantian antar scene (1 scene = 1 tokoh
  // yang berbicara). Perbaikan pembicara dilakukan deterministik di sini,
  // bukan dengan diam-diam memakai suara narator.
  const petakanSceneDracin = (scenesMentah: any[], peran: string[], bible: DracinBible) => {
    const bibleTeks = susunBibleTeks(bible);
    const mentah = scenesMentah.slice(0, peran.length).map((scene: any, index: number) => {
      const vo = potongVoiceoverOmni(String(scene?.voiceover || ''), MAKS_KATA_DIALOG_DRACIN);
      let vp = String(scene?.video_prompt || '').trim();
      if (globalPromptStyle === GAYA_DRACIN) {
        vp = pastikanGayaDracin(vp);
        if (!vp.includes('Chinese drama (C-drama) pacing')) vp = `${vp}\n${DRACIN_SINEMATIK_DIRECTION}`;
      } else if (!vp.toLowerCase().includes(globalPromptStyle.toLowerCase())) {
        vp = vp ? `${globalPromptStyle} animation. ${vp}` : `${globalPromptStyle} animation.`;
      }
      vp = tempelBibleKePromptVideo(vp, bibleTeks);
      // Dracin: prompt video MEMBAWA dialog + arahan lip sync ke NexaBot
      // Omni Flash 1.2 (bukan video bisu) — pembicara + dialog final scene
      // ini, gender dari bible supaya kata ganti di prompt benar.
      // Catatan: seimbangkanPembicaraDracin di bawah bisa mengganti
      // speaker; prompt dibangun ulang dari dialog final di batch loop.
      const pembicaraAwal = String(scene?.speaker || '').trim();
      const tokohAwal = bible.tokoh.find((t) => t.nama.trim().toLowerCase() === pembicaraAwal.toLowerCase());
      return {
        scene: Number(scene?.scene) || index + 1,
        role: peran[index] || String(scene?.role || ''),
        speaker: pembicaraAwal,
        voice: undefined as NarasiVoiceId | undefined,
        voiceover: vo,
        visual: String(scene?.visual || ''),
        video_prompt: susunPromptVideoDracin(vp, pembicaraAwal, vo, tokohAwal ? tebakGenderTokohDracin(tokohAwal) : null),
      };
    });
    return seimbangkanPembicaraDracin(mentah, bible).map((s) => ({
      ...s,
      voice: suaraUntukSpeakerDracin(bible, s.speaker),
    }));
  };

  // Perbaiki dialog Dracin SETELAH Gemini mengembalikan scene: validasi
  // apakahNarasiDracin/validasiDialogDracin di PR #75 hanya ada di
  // omniScript + test — TIDAK PERNAH dipanggil di halaman ini — jadi
  // voiceover narasi lolos mentah-mentah ke TTS dan terdengar seperti
  // dongeng yang dibacakan, padahal speaker-nya sudah dibetulkan jadi
  // nama tokoh. Di sini penegakannya deterministik: scene yang masih
  // narasi ditulis ulang Gemini (satu panggilan perbaikan untuk semua
  // scene bermasalah, dengan contoh dialog benar/salah); kalau setelah
  // perbaikan masih ada yang narasi, generasi GAGAL dengan pesan jelas
  // — narasi tidak boleh lolos diam-diam ke video. Dipanggil
  // generateDracinScenes dan generateDracinContinue, SEBELUM scene
  // ditampilkan / video dibuat (belum ada saldo yang terpotong di sini).
  const perbaikiDialogDracin = async <T extends DracinScene>(scenes: T[], bible: DracinBible): Promise<T[]> => {
    const bermasalah = scenes.filter((s) => apakahNarasiDracin(s.voiceover, bible));
    if (bermasalah.length === 0) return scenes;
    const lawan = (speaker: string) => bible.tokoh.find((t) => t.nama !== speaker)?.nama ?? '';
    const daftar = bermasalah
      .map((s) => `Scene ${s.scene} (${s.role}) — yang berbicara: ${s.speaker || '(tidak ada)'} kepada ${lawan(s.speaker || '') || '(lawan bicara)'} — visual: ${s.visual || '-'}\nNarasi yang SALAH: "${s.voiceover}"`)
      .join('\n\n');
    const prompt = `Tulis ulang voiceover scene Dracin berikut menjadi DIALOG LANGSUNG yang diucapkan tokoh yang berbicara kepada lawan bicaranya. Hanya ganti voiceover-nya — jangan ubah speaker, role, atau visual scene.

${daftar}

${CONTOH_DIALOG_DRACIN}

ATURAN WAJIB:
1. Setiap voiceover hasil perbaikan HARUS dialog langsung yang diucapkan pembicara kepada lawan bicaranya (orang pertama/kedua: "Aku...", "Kamu...", pertanyaan, atau perintah) — BUKAN narasi orang ketiga, BUKAN deskripsi adegan.
2. Bahasa Indonesia, ${MIN_KATA_DIALOG_DRACIN}-${MAKS_KATA_DIALOG_DRACIN} kata, maksimal 2 kalimat pendek — dialog harus cukup panjang untuk mengisi hampir 15 detik scene (beri jeda natural antar kalimat, jangan menumpuk semua kata di awal).
3. Kembalikan HANYA voiceover pengganti untuk scene yang tercantum, dengan nomor scene yang sama persis.`;
    const systemInstruction = 'Anda penulis DIALOG drama Cina (dracin) versi Indonesia. Tulis HANYA dialog langsung yang diucapkan tokoh itu sendiri kepada lawan bicaranya — BUKAN narasi penjelasan, BUKAN dongeng. Output JSON sesuai skema.';
    const schema = {
      type: Type.OBJECT,
      properties: {
        perbaikan: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              scene: { type: Type.NUMBER },
              voiceover: { type: Type.STRING },
            },
            required: ['scene', 'voiceover'],
          },
        },
      },
      required: ['perbaikan'],
    };
    const parsed = await callGeminiAPI(prompt, systemInstruction, schema);
    const hasil = scenes.map((s) => ({ ...s }));
    for (const item of Array.isArray(parsed?.perbaikan) ? parsed.perbaikan : []) {
      const target = hasil.find((s) => s.scene === Number(item?.scene));
      const teks = String(item?.voiceover || '').trim();
      if (target && teks) {
        target.voiceover = potongVoiceoverOmni(teks, MAKS_KATA_DIALOG_DRACIN);
        // Prompt video ikut dibangun ulang dari dialog hasil perbaikan —
        // kalau tidak, video_prompt lama yang dipakai batch tidak memuat
        // dialog baru. (Batch loop juga membangun ulang dari dialog
        // final; ini menjaga scene yang tersimpan tetap konsisten.)
        const tokohTarget = bible.tokoh.find((t) => t.nama.trim().toLowerCase() === String(target.speaker || '').trim().toLowerCase());
        target.video_prompt = susunPromptVideoDracin(target.video_prompt, target.speaker || '', target.voiceover, tokohTarget ? tebakGenderTokohDracin(tokohTarget) : null);
      }
    }
    const masih = hasil.filter((s) => apakahNarasiDracin(s.voiceover, bible));
    if (masih.length > 0) {
      throw new Error(`Scene ${masih.map((s) => s.scene).join(', ')} masih berbentuk narasi setelah diperbaiki — tekan "Buat Dialog Dracin" lagi untuk coba ulang.`);
    }
    return hasil;
  };

  const generateDracinJudul = async () => {
    const trope = dracinTrope.trim();
    if (!trope || loadingDracinJudul) {
      if (!trope) setAppError('Isi dulu tema/trope dracin-nya — contoh: CEO dingin + gadis miskin.');
      return;
    }
    setAppError('');
    if (aiServer.configured === false) {
      setAiSettingsOpen(true);
      setAppError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.');
      return;
    }
    setLoadingDracinJudul(true);
    try {
      const prompt = `Buatkan TEPAT ${MAKS_JUDUL_DRACIN} ide judul drama Cina (dracin) versi Indonesia dari tema/trope berikut.
Tema/trope: ${trope}

ATURAN WAJIB:
1. TEPAT ${MAKS_JUDUL_DRACIN} ide, masing-masing dengan judul + logline 1 kalimat + alasan singkat.
2. Judul Bahasa Indonesia, terasa dracin (konflik kelas/status, rahasia, kontrak, salah paham) tetapi tetap Bahasa Indonesia.
3. Tanpa clickbait berlebihan, tanpa klaim yang tidak ada di trope.`;
      const systemInstruction = 'Anda penulis judul drama Cina versi Indonesia. Output JSON sesuai skema. Judul dan logline HANYA Bahasa Indonesia.';
      const schema = {
        type: Type.OBJECT,
        properties: {
          ide: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                judul: { type: Type.STRING },
                logline: { type: Type.STRING },
                alasan: { type: Type.STRING },
              },
              required: ['judul', 'logline', 'alasan'],
            },
          },
        },
        required: ['ide'],
      };
      const parsed = await callGeminiAPI(prompt, systemInstruction, schema);
      const ide = (Array.isArray(parsed?.ide) ? parsed.ide : [])
        .map((item: any) => ({
          judul: String(item?.judul || '').trim(),
          logline: String(item?.logline || '').trim(),
          alasan: String(item?.alasan || '').trim(),
        }))
        .filter((item) => item.judul && item.logline)
        .slice(0, MAKS_JUDUL_DRACIN);
      if (!ide.length) throw new Error('Gemini tidak mengembalikan ide judul. Coba trope yang lebih spesifik.');
      setDracinIdeJudul(ide);
      setDracinBible((prev) => ({ ...prev, trope }));
    } catch (e: any) {
      handleApiError(e, 'Gagal membuat ide judul Dracin.');
    } finally {
      setLoadingDracinJudul(false);
    }
  };

  // === Tokoh Otomatis: Gemini mengisi Character Bible dari judul + logline
  // yang sudah dikunci. Ini PREFILL — user tetap bisa edit tiap field,
  // hapus/ganti satu tokoh, atau acak ulang. Judul/logline TIDAK diubah di
  // sini. Suara tidak diminta dari Gemini (parse memakai suara slot bible).
  const generateDracinTokoh = async (bibleOverride?: DracinBible) => {
    if (loadingDracinTokoh || loadingScenes) return;
    const bible = bibleOverride ?? dracinBible;
    if (!bible.judul.trim() || !bible.logline.trim()) {
      setAppError('Pilih dulu judul Dracin-nya — tokoh otomatis dibuat dari judul + logline.');
      return;
    }
    if (dracinHistory) {
      setAppError('Tokoh sudah dikunci setelah Episode 1 dibuat — ganti tokoh lewat seri baru.');
      return;
    }
    setAppError('');
    if (aiServer.configured === false) {
      setAiSettingsOpen(true);
      setAppError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.');
      return;
    }
    setLoadingDracinTokoh(true);
    setDracinKonfirmasiGantiTokoh(false);
    try {
      const jumlah = bible.tokoh.length;
      const prompt = `Buatkan TEPAT ${jumlah} tokoh utama drama Cina (dracin) versi Indonesia untuk judul berikut.
Judul: "${bible.judul}"
Logline: ${bible.logline}
Tema/trope: ${bible.trope || '-'}

ATURAN WAJIB:
1. TEPAT ${jumlah} tokoh, masing-masing lengkap: nama, peran, umur, penampilan, pakaian khas, sifat, DAN gender ('perempuan' atau 'laki-laki', sesuai nama/peran/penampilan yang kamu buat — gender ini menentukan suara tokoh: cewek memakai suara cewek, cowok memakai suara cowok, jadi jangan salah).
2. Nama harus nama orang Indonesia yang terasa dracin (boleh nama Tionghoa-Indonesia), 1-2 kata, maks 40 karakter. Tiap tokoh beda nama, jangan pakai nama generik seperti "Tokoh 1" atau nama yang sama dengan tokoh serial terkenal.
3. Peran mengikuti trope/logline (misal CEO dingin, gadis miskin, sahabat, antagonis) — jangan peran yang tidak ada hubungannya dengan logline.
4. Penampilan: rambut, mata, tinggi. Pakaian khas: satu setelan yang langsung dikenali. Sifat: singkat, 1 kalimat.
5. Semua teks Bahasa Indonesia.`;
      const systemInstruction = 'Anda penulis karakter drama Cina versi Indonesia. Output JSON sesuai skema. Semua teks Bahasa Indonesia.';
      const schema = {
        type: Type.OBJECT,
        properties: {
          tokoh: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                nama: { type: Type.STRING },
                peran: { type: Type.STRING },
                umur: { type: Type.STRING },
                penampilan: { type: Type.STRING },
                pakaianKhas: { type: Type.STRING },
                sifat: { type: Type.STRING },
                gender: { type: Type.STRING, enum: ['perempuan', 'laki-laki'] },
              },
              required: ['nama', 'peran', 'umur', 'penampilan', 'pakaianKhas', 'sifat', 'gender'],
            },
          },
        },
        required: ['tokoh'],
      };
      const parsed = await callGeminiAPI(prompt, systemInstruction, schema);
      const tokohBaru = parseTokohDracinOtomatis(parsed?.tokoh, bible);
      if (!tokohBaru) throw new Error('Gemini mengembalikan tokoh yang tidak lengkap atau namanya duplikat. Coba generate ulang tokoh.');
      setDracinBible((prev) => ({ ...prev, tokoh: tokohBaru }));
      setDracinTokohOtomatisPesan('Tokoh diisi otomatis dari judul — silakan edit nama atau detailnya kalau ada yang kurang pas.');
    } catch (e: any) {
      handleApiError(e, 'Gagal membuat tokoh Dracin otomatis.');
    } finally {
      setLoadingDracinTokoh(false);
    }
  };

  // Tombol "Isi Tokoh Otomatis" / "Acak Ulang Tokoh": bila tokoh sudah
  // terisi, klik pertama hanya mempersenjatai konfirmasi (label berubah),
  // klik kedua baru generate. Bila tokoh masih kosong, langsung generate.
  const mintaGenerateUlangTokoh = () => {
    if (tokohDracinTerisi(dracinBible) && !dracinKonfirmasiGantiTokoh) {
      setDracinKonfirmasiGantiTokoh(true);
      return;
    }
    void generateDracinTokoh();
  };

  const generateDracinScenes = async () => {
    if (loadingScenes) return;
    setAppError('');
    if (aiServer.configured === false) {
      setAiSettingsOpen(true);
      setAppError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.');
      return;
    }
    const validasi = validasiDracinBible(dracinBible);
    if (!validasi.ok) {
      setDracinTampilkanMasalah(true);
      setAppError(`Lengkapi dulu Character Bible Dracin: ${validasi.masalah[0]}`);
      return;
    }
    const bible = dracinBible;
    const bibleTeks = susunBibleTeks(bible);
    const peran = peranDracinUntukJumlah(omniSceneCount);
    setLoadingScenes(true);
    setOmniTema('');
    const mulai = Date.now();
    setOmniStatus('0 detik');
    const detak = setInterval(() => setOmniStatus(`${Math.round((Date.now() - mulai) / 1000)} detik`), 1000);
    try {
      const prompt = `Buat skrip dialog drama Cina (dracin) versi Indonesia menjadi TEPAT ${omniSceneCount} scene untuk video vertikal berdurasi 15 detik per scene.
${bibleTeks}
Gaya animasi yang dipilih: ${globalPromptStyle}
${globalPromptStyle === GAYA_DRACIN ? `Arahan gaya untuk Dracin Sinematik: ${DRACIN_SINEMATIK_DIRECTION}` : ''}
Teknik hook untuk scene 1: ${omniHookTechnique}
Rasio video target: ${omniAspectRatio}

${CONTOH_DIALOG_DRACIN}

ATURAN MUTLAK:
1. Tepat ${omniSceneCount} scene, bernomor 1 sampai ${omniSceneCount}.
2. Role scene BERURUTAN: ${peran.join(' -> ')}. Scene 1 = HOOK yang menghentikan scroll. Scene terakhir = CLIFFHANGER yang membuat penonton menunggu episode berikutnya.
3. Jangan ubah nama, peran, umur, penampilan, pakaian, sifat, atau suara tokoh. Jangan menambah tokoh utama baru tanpa diminta.
4. voiceover: DIALOG LANGSUNG yang diucapkan tokoh yang berbicara — BUKAN narasi penjelasan, BUKAN dongeng. Tiap scene punya speaker yang WAJIB nama tokoh dari bible (ejaan sama persis dengan bible; DILARANG "Narator"). Dialog Bahasa Indonesia, ${MIN_KATA_DIALOG_DRACIN}-${MAKS_KATA_DIALOG_DRACIN} kata, maksimal 2 kalimat pendek yang natural seperti drama sungguhan (contoh: "Kamu lagi di mana?" / "Iya, saya lagi di sini.") — dialog harus cukup panjang untuk mengisi hampir 15 detik scene (beri jeda natural antar kalimat, jangan menumpuk semua kata di awal). DILARANG keras kalimat narasi orang ketiga ("Dia pergi ke kantor...", "Mereka pun berpisah...", "Keesokan harinya...") dan dilarang mendeskripsikan adegan di voiceover — deskripsi adegan hanya di visual/video_prompt. Pembicara harus bergantian antar scene sebisa mungkin (A-B-A-B...), jangan semua scene 1 tokoh yang sama.
5. visual: deskripsi visual scene dalam Bahasa Indonesia, sesuai latar dan isi; wajib menyebut tokoh yang tampil di scene itu dengan nama + pakaian khasnya (bukan "pria itu" saja).
6. video_prompt: prompt sinematik BAHASA INGGRIS, satu paragraf, WAJIB menyebut gaya animasi "${globalPromptStyle}", kamera, gerakan kamera, lighting, dan durasi TEPAT 15 detik. JANGAN menulis instruksi voiceover atau dialog — sistem menambahkan suara tokoh yang berbicara untuk tiap scene secara terpisah.
7. ringkasan: ringkas cerita episode ini dalam Bahasa Indonesia (maks 600 karakter). cliffhanger: kalimat DIALOG terakhir episode ini (sama dengan voiceover scene terakhir).`;
      const systemInstruction = `Anda penulis DIALOG drama Cina (dracin) versi Indonesia. Output JSON sesuai skema. Ikuti Character Bible kata-per-kata; jangan ubah tokoh. Setiap voiceover adalah DIALOG LANGSUNG yang diucapkan tokoh itu sendiri — BUKAN narasi penjelasan, BUKAN dongeng. Bahasa Indonesia, ${MIN_KATA_DIALOG_DRACIN}-${MAKS_KATA_DIALOG_DRACIN} kata per scene agar pas 15 detik. Speaker WAJIB nama tokoh dari bible; DILARANG "Narator". Prompt video Bahasa Inggris dan WAJIB menyebut gaya animasi yang diminta. JANGAN menulis instruksi voiceover atau dialog di video_prompt — sistem menambahkan suara tokoh yang berbicara secara terpisah.`;
      const schema = {
        type: Type.OBJECT,
        properties: {
          judul: { type: Type.STRING },
          logline: { type: Type.STRING },
          ringkasan: { type: Type.STRING },
          cliffhanger: { type: Type.STRING },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                role: { type: Type.STRING },
                speaker: { type: Type.STRING },
                voiceover: { type: Type.STRING },
                visual: { type: Type.STRING },
                video_prompt: { type: Type.STRING },
              },
              required: ['scene', 'role', 'speaker', 'voiceover', 'visual', 'video_prompt'],
            },
          },
        },
        required: ['scenes'],
      };
      const parsed = await callGeminiAPI(prompt, systemInstruction, schema);
      const scenesMentah = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
      if (!scenesMentah.length) throw new Error('Gemini tidak mengembalikan scene. Coba lagi atau lengkapi bible-nya.');
      let scenes = petakanSceneDracin(scenesMentah, peran, bible);
      scenes = await perbaikiDialogDracin(scenes, bible);
      const ringkasan = potongRingkasanEpisode(String(parsed?.ringkasan || scenes.map((s) => s.voiceover).join(' ')));
      // Cliffhanger = dialog terakhir. Kalau cliffhanger dari Gemini
      // masih narasi, pakai dialog scene terakhir — jangan biarkan
      // narasi lolos lewat field cliffhanger.
      const cliffhanger = !apakahNarasiDracin(String(parsed?.cliffhanger || ''), bible) && String(parsed?.cliffhanger || '').trim()
        ? String(parsed?.cliffhanger || '').trim()
        : scenes[scenes.length - 1]?.voiceover || '';
      const episodeBaru: DracinEpisode = {
        episode: 1,
        judul: bible.judul,
        logline: bible.logline,
        ringkasan,
        cliffhanger,
        scenes,
      };
      setOmniTema(bible.judul);
      setOmniScenes(scenes);
      setOmniScenesSource('dracin');
      setDracinEpisode(1);
      setDracinAutoLanjut(false);
      dracinAutoLanjutUntukRef.current = null;
      // Ep 1 memulai riwayat baru untuk judul ini (menimpa riwayat lama).
      simpanDracinHistory({ judul: bible.judul, logline: bible.logline, bible, episode: [episodeBaru] });
    } catch (error: any) {
      handleApiError(error, 'Gagal membuat dialog Dracin.');
    } finally {
      clearInterval(detak);
      setOmniStatus('');
      setLoadingScenes(false);
    }
  };

  // Lanjut Episode Berikutnya: episode baru (selalu 6 scene) dari cliffhanger
  // episode terakhir. Judul + bible + gaya + foto + suara TIDAK di-reset.
  // Mengembalikan true bila episode baru berhasil dibuat, false bila gagal
  // / ditolak — dipakai toggle auto-lanjut supaya 1 nyala toggle hanya
  // menembak 1 episode.
  const generateDracinContinue = async (): Promise<boolean> => {
    if (loadingScenes || loadingDracinContinue) return false;
    setAppError('');
    if (aiServer.configured === false) {
      setAiSettingsOpen(true);
      setAppError('Kunci Gemini server belum diisi admin. Hubungi admin — fitur generasi belum bisa dipakai.');
      return false;
    }
    if (!dracinHistory || dracinHistory.episode.length === 0) {
      setAppError('Belum ada episode Dracin — buat Episode 1 dulu.');
      return false;
    }
    if (!dracinBisaLanjut) {
      setAppError('Episode ini belum punya ringkasan + cliffhanger yang tersimpan — buat episode dulu sampai selesai.');
      return false;
    }
    const validasi = validasiDracinBible(dracinBible);
    if (!validasi.ok) {
      setDracinTampilkanMasalah(true);
      setAppError(`Character Bible berubah dan belum lengkap: ${validasi.masalah[0]}`);
      return false;
    }
    const bible = dracinBible;
    const episodeBerikutnya = dracinHistory.episode.length + 1;
    const peran = peranDracinLanjutan();
    const jumlahScene = 6;
    setOmniSceneCount(6);
    setLoadingDracinContinue(true);
    setLoadingScenes(true);
    const mulai = Date.now();
    setOmniStatus('0 detik');
    const detak = setInterval(() => setOmniStatus(`${Math.round((Date.now() - mulai) / 1000)} detik`), 1000);
    try {
      const konteks = susunKonteksContinue(
        { judul: dracinHistory.judul, logline: dracinHistory.logline, bible, episode: dracinHistory.episode },
        dracinArahLanjutan,
      );
      const prompt = `Lanjutkan drama Cina (dracin) versi Indonesia berikut ke Episode ${episodeBerikutnya}. Buat TEPAT ${jumlahScene} scene untuk video vertikal berdurasi 15 detik per scene.
${konteks}
Gaya animasi yang dipilih: ${globalPromptStyle}
${globalPromptStyle === GAYA_DRACIN ? `Arahan gaya untuk Dracin Sinematik: ${DRACIN_SINEMATIK_DIRECTION}` : ''}
Teknik hook untuk scene 1: ${omniHookTechnique}
Rasio video target: ${omniAspectRatio}

${CONTOH_DIALOG_DRACIN}

ATURAN MUTLAK:
1. Tepat ${jumlahScene} scene, bernomor 1 sampai ${jumlahScene}.
2. Role scene BERURUTAN: ${peran.join(' -> ')}. Scene 1 = HOOK yang melanjutkan cliffhanger episode sebelumnya. Scene terakhir = CLIFFHANGER BARU yang membuat penonton menunggu episode berikutnya.
3. Jangan mengulang plot/scene yang sudah ada. Jangan mengubah nama, peran, umur, penampilan, pakaian, sifat, atau hubungan tokoh. Jangan menambah tokoh utama baru tanpa diminta.
4. voiceover: DIALOG LANGSUNG yang diucapkan tokoh yang berbicara — BUKAN narasi penjelasan, BUKAN dongeng. Tiap scene punya speaker yang WAJIB nama tokoh dari bible (ejaan sama persis dengan bible; DILARANG "Narator"). Dialog Bahasa Indonesia, ${MIN_KATA_DIALOG_DRACIN}-${MAKS_KATA_DIALOG_DRACIN} kata, maksimal 2 kalimat pendek yang natural seperti drama sungguhan (contoh: "Kamu lagi di mana?" / "Iya, saya lagi di sini.") — dialog harus cukup panjang untuk mengisi hampir 15 detik scene (beri jeda natural antar kalimat, jangan menumpuk semua kata di awal). DILARANG keras kalimat narasi orang ketiga ("Dia pergi ke kantor...", "Mereka pun berpisah...", "Keesokan harinya...") dan dilarang mendeskripsikan adegan di voiceover — deskripsi adegan hanya di visual/video_prompt. Pembicara harus bergantian antar scene sebisa mungkin (A-B-A-B...), jangan semua scene 1 tokoh yang sama.
5. visual: deskripsi visual scene dalam Bahasa Indonesia; wajib menyebut tokoh yang tampil dengan nama + pakaian khasnya.
6. video_prompt: prompt sinematik BAHASA INGGRIS, satu paragraf, WAJIB menyebut gaya animasi "${globalPromptStyle}", kamera, gerakan kamera, lighting, dan durasi TEPAT 15 detik. JANGAN menulis instruksi voiceover atau dialog.
7. ringkasan: ringkas cerita episode baru ini dalam Bahasa Indonesia (maks 600 karakter). cliffhanger: kalimat DIALOG terakhir episode baru ini (sama dengan voiceover scene terakhir).`;
      const systemInstruction = `Anda penulis DIALOG drama Cina (dracin) versi Indonesia. Output JSON sesuai skema. Lanjutkan cerita dari konteks yang diberikan; jangan mengulang plot dan jangan mengubah tokoh atau judul. Setiap voiceover adalah DIALOG LANGSUNG yang diucapkan tokoh itu sendiri — BUKAN narasi penjelasan, BUKAN dongeng. Bahasa Indonesia, ${MIN_KATA_DIALOG_DRACIN}-${MAKS_KATA_DIALOG_DRACIN} kata per scene. Speaker WAJIB nama tokoh dari bible; DILARANG "Narator". Prompt video Bahasa Inggris dan WAJIB menyebut gaya animasi yang diminta.`;
      const schema = {
        type: Type.OBJECT,
        properties: {
          judul: { type: Type.STRING },
          logline: { type: Type.STRING },
          ringkasan: { type: Type.STRING },
          cliffhanger: { type: Type.STRING },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene: { type: Type.NUMBER },
                role: { type: Type.STRING },
                speaker: { type: Type.STRING },
                voiceover: { type: Type.STRING },
                visual: { type: Type.STRING },
                video_prompt: { type: Type.STRING },
              },
              required: ['scene', 'role', 'speaker', 'voiceover', 'visual', 'video_prompt'],
            },
          },
        },
        required: ['scenes'],
      };
      const parsed = await callGeminiAPI(prompt, systemInstruction, schema);
      const scenesMentah = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
      if (!scenesMentah.length) throw new Error('Gemini tidak mengembalikan scene lanjutan. Coba lagi.');
      let scenes = petakanSceneDracin(scenesMentah, peran, bible);
      scenes = await perbaikiDialogDracin(scenes, bible);
      const ringkasan = potongRingkasanEpisode(String(parsed?.ringkasan || scenes.map((s) => s.voiceover).join(' ')));
      // Cliffhanger = dialog terakhir (lihat generateDracinScenes).
      const cliffhanger = !apakahNarasiDracin(String(parsed?.cliffhanger || ''), bible) && String(parsed?.cliffhanger || '').trim()
        ? String(parsed?.cliffhanger || '').trim()
        : scenes[scenes.length - 1]?.voiceover || '';
      const episodeBaru: DracinEpisode = {
        episode: episodeBerikutnya,
        judul: dracinHistory.judul,
        logline: dracinHistory.logline,
        ringkasan,
        cliffhanger,
        scenes,
        ...(dracinArahLanjutan.trim() ? { arahLanjutan: potongArahLanjutan(dracinArahLanjutan) } : {}),
      };
      const historyBaru: DracinHistory = {
        judul: dracinHistory.judul,
        logline: dracinHistory.logline,
        bible,
        episode: [...dracinHistory.episode, episodeBaru],
      };
      // Continue tidak me-reset bible/judul/gaya/foto/suara/subtitle/musik —
      // hanya nomor episode + scene baru yang berganti. Hasil video episode
      // lama dibersihkan supaya tidak tertukar (unduh dulu sebelum lanjut).
      // Toggle auto-lanjut juga dimatikan di sini: 1 nyala toggle hanya
      // untuk 1 episode lanjutan, episode berikutnya butuh aksi user lagi.
      clearOmniBatch();
      clearOmniVideo();
      setOmniCaption(null);
      setOmniTema(dracinHistory.judul);
      setOmniScenes(scenes);
      setOmniScenesSource('dracin');
      setDracinEpisode(episodeBerikutnya);
      setDracinArahLanjutan('');
      setDracinAutoLanjut(false);
      simpanDracinHistory(historyBaru);
      return true;
    } catch (error: any) {
      handleApiError(error, 'Gagal melanjutkan episode Dracin.');
      return false;
    } finally {
      clearInterval(detak);
      setOmniStatus('');
      setLoadingScenes(false);
      setLoadingDracinContinue(false);
    }
  };

  // Toggle auto-lanjut: begitu dinyalakan, episode berikutnya langsung
  // dibuat dari cliffhanger episode ini — tanpa tekan tombol manual.
  // Maks 1 episode otomatis per nyala toggle: penanda episode dicatat
  // sebelum menembak, dan toggle dimatikan setelah selesai (apa pun
  // hasilnya). Menyalakan toggle dua kali untuk episode yang sama tidak
  // menembak dua kali.
  const aktifkanAutoLanjutDracin = async (aktif: boolean) => {
    setDracinAutoLanjut(aktif);
    if (!aktif) return;
    if (dracinAutoLanjutUntukRef.current === dracinEpisode) {
      // Episode ini sudah pernah di-auto — jangan tembak lagi, dan
      // jangan biarkan toggle nyala tanpa aksi.
      setDracinAutoLanjut(false);
      return;
    }
    if (!dracinBisaLanjut || loadingScenes || loadingDracinContinue) {
      setDracinAutoLanjut(false);
      return;
    }
    dracinAutoLanjutUntukRef.current = dracinEpisode;
    await generateDracinContinue();
    setDracinAutoLanjut(false);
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
                      <h2 className="text-2xl font-bold text-slate-900 mb-2">{omniMode === 'narasi' ? 'Satu narasi. 3–6 scene. Skrip step by step.' : omniMode === 'dracin' ? 'Dracin. 6 scene. Satu episode, satu cliffhanger.' : 'Satu ide. 3–6 scene. Narasi + prompt siap copy.'}</h2>
                      <p className="text-sm font-medium text-slate-500 leading-relaxed">{omniMode === 'narasi' ? 'Tempel narasi apa pun — proses, cerita, tutorial, edukasi. AI mendeteksi temanya otomatis, memecahnya jadi Hook → langkah-langkah → penutup, lalu buatkan narasi dan prompt video tiap scene.' : omniMode === 'dracin' ? 'Pilih judul, isi karakter, AI buatkan narasi drama Cina versi Indonesia — maks 6 scene 90 detik per episode, bisa lanjut ke episode berikutnya.' : 'Pilih jumlah scene, lalu dapatkan narasi dan prompt video tiap scene. Copy hasilnya, buka ARKX Studio, dan generate videonya di sana memakai NexaBot.'}</p>
                    </div>
                    <div className="shrink-0 rounded-xl bg-indigo-50 border border-indigo-100 px-5 py-3 text-center">
                      <div className="text-3xl font-extrabold text-indigo-700">15<span className="text-sm ml-1">detik</span></div>
                      <div className="text-xs font-semibold text-indigo-500 mt-1">per scene · {omniSceneCount} scene</div>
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
                      aria-checked={omniMode === 'dracin'}
                      onClick={pilihModeDracin}
                      disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch}
                      className={`rounded-xl border px-3 py-3 text-center transition-all disabled:opacity-60 ${omniMode === 'dracin' ? 'border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'}`}
                    >
                      <span className="block text-sm font-extrabold leading-none">Dracin</span>
                      <span className={`mt-1 block text-[11px] font-bold ${omniMode === 'dracin' ? 'text-indigo-500' : 'text-slate-400'}`}>Drama Cina Indo · judul + karakter</span>
                    </button>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 mb-6 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600">
                    <span><strong className="text-slate-800">Model:</strong> <code>NexaBot · Omni Flash 1.2</code></span>
                    <span><strong className="text-slate-800">API:</strong> Relay NexaBot (t2v)</span>
                    <span><strong className="text-slate-800">Output:</strong> MP4 · 720p · audio native</span>
                  </div>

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
                         <option value="Dracin Sinematik">Dracin Sinematik · drama Cina, live-action sinematik</option>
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
                  ) : omniMode === 'dracin' ? (
                    <div className="mb-5">
                      <h3 className="text-sm font-bold text-slate-800 mb-1">Dracin — Drama Cina versi Indonesia</h3>
                      <p className="text-[11px] text-slate-400 leading-relaxed mb-4">Pilih judul, isi karakter, AI buatkan narasi mengikuti judul + karakter. Maks 6 scene (90 detik) per episode, bisa lanjut ke episode berikutnya.</p>
                      <div className="mb-5">
                        <label htmlFor="dracin-trope" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Langkah 1 — Tema / Trope Dracin</label>
                        <textarea id="dracin-trope" value={dracinTrope} onChange={e => setDracinTrope(e.target.value)} disabled={loadingDracinJudul || loadingScenes || dracinJudulTerkunci} maxLength={300} placeholder="Contoh: CEO dingin + gadis miskin yang bekerja di kafe" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-medium placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 resize-y min-h-[80px]" />
                        <div className="flex items-center justify-between gap-3 mt-2">
                          <p className="text-[11px] text-slate-400 leading-relaxed">Gemini memberi {MAKS_JUDUL_DRACIN} ide judul Bahasa Indonesia — kamu pilih 1, judul + logline dikunci.</p>
                          <button type="button" onClick={generateDracinJudul} disabled={loadingDracinJudul || loadingScenes || !dracinTrope.trim() || dracinJudulTerkunci} className="shrink-0 inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white px-4 py-2.5 text-xs font-bold transition-colors">
                            {loadingDracinJudul ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                            {loadingDracinJudul ? 'Mencari judul…' : 'Minta 5 Ide Judul'}
                          </button>
                        </div>
                        {dracinIdeJudul.length > 0 && !dracinJudulTerkunci && (
                          <div className="grid gap-2 mt-3">
                            {dracinIdeJudul.map((ide, idx) => (
                              <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                                <p className="text-sm font-extrabold text-slate-900">{ide.judul}</p>
                                <p className="text-xs text-slate-600 leading-relaxed mt-0.5">{ide.logline}</p>
                                <p className="text-[11px] text-slate-400 mt-1">{ide.alasan}</p>
                                <button type="button" onClick={() => pilihDracinJudul(ide)} disabled={loadingScenes} className="mt-2 inline-flex items-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-2 text-xs font-bold">Pilih judul ini</button>
                              </div>
                            ))}
                          </div>
                        )}
                        {dracinJudulTerkunci && dracinBible.judul && (
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 mt-3">
                            <p className="text-sm font-extrabold text-slate-900">Judul dikunci: {dracinBible.judul}</p>
                            <p className="text-xs text-slate-600 leading-relaxed mt-0.5">{dracinBible.logline}</p>
                            <div className="flex flex-wrap items-center gap-3 mt-3">
                              <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
                                <input type="checkbox" checked={dracinSeriBaruPakaiBible} onChange={e => setDracinSeriBaruPakaiBible(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
                                Pakai bible yang sama untuk seri baru
                              </label>
                              <button type="button" onClick={mulaiSeriDracinBaru} disabled={loadingScenes || loadingOmniBatch || mergingBatch} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Ganti judul / seri baru</button>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="mb-5">
                        <span className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Langkah 2 — Karakter (Character Bible)</span>
                        <p className="text-[11px] text-slate-400 leading-relaxed mb-3">Isi {MIN_TOKOH_DRACIN}–{MAKS_TOKOH_DRACIN} tokoh utama. Bible ini disimpan di browser dan dipakai ulang di episode berikutnya — karakter tetap sama.</p>
                        <div className="flex flex-wrap items-center gap-3 mb-3">
                          <button type="button" onClick={mintaGenerateUlangTokoh} disabled={loadingDracinTokoh || loadingScenes || !dracinJudulTerkunci || !!dracinHistory} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white px-4 py-2.5 text-xs font-bold transition-colors">
                            {loadingDracinTokoh ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                            {loadingDracinTokoh ? 'Membuat tokoh…' : tokohDracinTerisi(dracinBible) ? (dracinKonfirmasiGantiTokoh ? 'Yakin ganti semua tokoh?' : 'Acak Ulang Tokoh') : 'Isi Tokoh Otomatis'}
                          </button>
                          <p className="text-[11px] text-slate-400 leading-relaxed">{!dracinJudulTerkunci ? 'Pilih judul dulu — tokoh otomatis dibuat dari judul.' : dracinHistory ? 'Tokoh dikunci setelah Episode 1 dibuat — ganti tokoh lewat seri baru.' : 'Tokoh dibuat otomatis dari judul, tetap bisa diedit satu-satu.'}</p>
                        </div>
                        {dracinKonfirmasiGantiTokoh && (
                          <p className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">Tokoh yang sudah diisi akan diganti semua dengan tokoh baru dari Gemini. Judul tidak berubah — klik sekali lagi untuk lanjut.</p>
                        )}
                        {dracinTokohOtomatisPesan && (
                          <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mb-3">{dracinTokohOtomatisPesan}</p>
                        )}
                        <div className="grid gap-3">
                          {dracinBible.tokoh.map((tokoh, idx) => (
                            <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                              <div className="flex items-center justify-between mb-3">
                                <span className="text-sm font-extrabold text-slate-800">Tokoh {idx + 1}</span>
                                {dracinBible.tokoh.length > MIN_TOKOH_DRACIN && (
                                  <button type="button" onClick={() => hapusTokohDracin(idx)} disabled={loadingScenes} className="text-xs font-bold text-rose-600 hover:text-rose-700">Hapus tokoh</button>
                                )}
                              </div>
                              <div className="grid sm:grid-cols-2 gap-3">
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Nama</label>
                                  <input type="text" value={tokoh.nama} maxLength={40} onChange={e => ubahTokohDracin(idx, 'nama', e.target.value)} onFocus={() => mulaiEditNamaTokohDracin(idx)} onBlur={() => selesaikanGantiNamaTokohDracin(idx)} disabled={loadingScenes} placeholder="Contoh: Arka" className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                                  <p className="text-[11px] text-slate-400 mt-1">Nama bisa diganti kapan saja — scene, voiceover, dan episode berikutnya ikut memakai nama baru.</p>
                                </div>
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Peran</label>
                                  <input type="text" value={tokoh.peran} maxLength={60} onChange={e => ubahTokohDracin(idx, 'peran', e.target.value)} disabled={loadingScenes} placeholder="Contoh: CEO dingin" className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Umur</label>
                                  <input type="text" value={tokoh.umur} maxLength={20} onChange={e => ubahTokohDracin(idx, 'umur', e.target.value)} disabled={loadingScenes} placeholder="Contoh: 28 tahun" className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Gender</label>
                                  <select value={tokoh.gender ?? ''} onChange={e => ubahTokohDracin(idx, 'gender', e.target.value)} disabled={loadingScenes} className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-100 cursor-pointer">
                                    <option value="">Belum diketahui</option>
                                    <option value="perempuan">Perempuan</option>
                                    <option value="laki-laki">Laki-laki</option>
                                  </select>
                                  <p className="text-[11px] text-slate-400 mt-1">Suara tokoh mengikuti gender — cewek suara cewek, cowok suara cowok.</p>
                                </div>
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Suara tokoh</label>
                                  <select value={tokoh.suara} onChange={e => ubahTokohDracin(idx, 'suara', e.target.value)} disabled={loadingScenes} className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-100 cursor-pointer">
                                    {NARASI_VOICE_OPTIONS.filter((option) => option.id === tokoh.suara || !tokoh.gender || genderSuaraDracin(option.id) === tokoh.gender).map(option => (
                                      <option key={option.id} value={option.id}>{option.label}</option>
                                    ))}
                                  </select>
                                  <p className="text-[11px] text-slate-400 mt-1">Suara tiap tokoh harus beda, dan beda dari narator.</p>
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Penampilan</label>
                                  <input type="text" value={tokoh.penampilan} maxLength={200} onChange={e => ubahTokohDracin(idx, 'penampilan', e.target.value)} disabled={loadingScenes} placeholder="Rambut, mata, tinggi — contoh: Rambut hitam rapi, mata tajam, tinggi 185 cm" className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Pakaian khas</label>
                                  <input type="text" value={tokoh.pakaianKhas} maxLength={120} onChange={e => ubahTokohDracin(idx, 'pakaianKhas', e.target.value)} disabled={loadingScenes} placeholder="Contoh: Setelan jas abu gelap" className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Sifat</label>
                                  <input type="text" value={tokoh.sifat} maxLength={120} onChange={e => ubahTokohDracin(idx, 'sifat', e.target.value)} disabled={loadingScenes} placeholder="Contoh: Dingin tapi perhatian" className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                        {dracinBible.tokoh.length < MAKS_TOKOH_DRACIN && (
                          <button type="button" onClick={tambahTokohDracin} disabled={loadingScenes} className="mt-3 inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">
                            <Plus className="w-4 h-4" /> Tambah tokoh ke-3
                          </button>
                        )}
                        <div className="mt-4">
                          <label htmlFor="dracin-narator" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Suara Narator (cadangan)</label>
                          <select id="dracin-narator" value={dracinBible.narator} onChange={e => setDracinBible(prev => ({ ...prev, narator: isNarasiVoiceId(e.target.value) ? e.target.value : prev.narator }))} disabled={loadingScenes} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-900 font-bold focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 cursor-pointer">
                            {NARASI_VOICE_OPTIONS.map(option => (
                              <option key={option.id} value={option.id}>{option.label} · natural</option>
                            ))}
                          </select>
                          <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">Tersimpan untuk kompatibilitas; dialog scene Dracin memakai suara tokoh yang berbicara, bukan narator. Suara tiap tokoh dipilih di kartu tokoh di atas.</p>
                        </div>
                        {dracinTampilkanMasalah && dracinMasalah.length > 0 && (
                          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
                            <p className="text-xs font-bold text-rose-700 mb-1">Lengkapi dulu bible-nya:</p>
                            <ul className="list-disc list-inside text-xs text-rose-600 leading-relaxed">
                              {dracinMasalah.map((m, i) => (<li key={i}>{m}</li>))}
                            </ul>
                          </div>
                        )}
                      </div>
                      <div className="mt-4">
                        <span className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Foto Referensi Gabungan (opsional)</span>
                        {omniKarakterFoto ? (
                          <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                            <img src={omniKarakterPreview} alt="Foto karakter referensi" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-bold text-slate-800">{omniKarakterFoto.name}</p>
                              <p className="text-[11px] text-slate-500 leading-relaxed">Foto ini dipakai sama di semua scene (1 foto per batch).</p>
                            </div>
                            <button type="button" onClick={() => pilihOmniKarakterFoto(null)} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Hapus</button>
                          </div>
                        ) : (
                          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 hover:border-indigo-300">
                            <Upload className="h-5 w-5 shrink-0 text-slate-400" />
                            <span>
                              <span className="block text-sm font-bold text-slate-800">Upload foto gabungan</span>
                              <span className="block text-[11px] text-slate-500 leading-relaxed">Satu foto untuk semua scene (1 foto per batch). Untuk 2 tokoh, upload foto gabungan kedua tokoh (misal foto berdua) — NexaBot i2v di halaman ini hanya memakai 1 foto referensi per batch. Foto perlu di-upload ulang setelah reload.</span>
                            </span>
                            <input type="file" accept="image/*" className="hidden" disabled={loadingOmni || loadingOmniBatch || mergingBatch} onChange={e => pilihOmniKarakterFoto(e.target.files?.[0] || null)} />
                          </label>
                        )}
                      </div>
                      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                        <span className="block text-sm font-bold text-slate-800">Subtitle otomatis: mati untuk Dracin</span>
                        <span className="block text-[11px] text-slate-500 leading-relaxed mt-0.5">Video Dracin tidak dibakar subtitle — edit subtitle manual sendiri. (Narasi Bebas tetap bisa pakai subtitle otomatis.)</span>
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
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50 p-3"><p className="text-xs font-bold text-indigo-600">4–11 detik</p><p className="text-sm font-bold text-slate-800 mt-1">{omniMode === 'narasi' ? 'Langkah-langkah' : omniMode === 'dracin' ? 'Konflik' : 'Penjelasan'}</p></div>
                    <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3"><p className="text-xs font-bold text-emerald-700">11–15 detik</p><p className="text-sm font-bold text-slate-800 mt-1">{omniMode === 'narasi' ? 'Penutup' : omniMode === 'dracin' ? 'Cliffhanger' : 'CTA'}</p></div>
                  </div>

                  <button onClick={omniMode === 'narasi' ? generateOmniScenesFromNarasi : omniMode === 'dracin' ? generateDracinScenes : generateOmniScenes} disabled={loadingScenes || loadingOmni || (omniMode === 'narasi' ? !omniNarasi.trim() : omniMode === 'dracin' ? !dracinJudulTerkunci : !omniIdea.trim())} className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-md shadow-indigo-600/20 active:scale-95">
                    {loadingScenes ? <Loader2 className="w-5 h-5 animate-spin" /> : <List className="w-5 h-5" />}
                    {loadingScenes ? `Menyusun ${omniSceneCount} scene…` : omniMode === 'dracin' ? `Buat Dialog Dracin & Prompt ${omniSceneCount} Scene` : `Buat Narasi & Prompt ${omniSceneCount} Scene`}
                  </button>
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <label htmlFor="omni-batch-model" className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Model Batch</label>
                    <select id="omni-batch-model" value={omniBatchModel} onChange={e => setOmniBatchModel(e.target.value as 'omni_flash' | 'omni_lama')} disabled={loadingOmni || loadingOmniBatch || mergingBatch} className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-100">
                      <option value="omni_flash">Omni Flash 1.2 (15 dtk)</option>
                      <option value="omni_lama">Omni Lama 10s</option>
                    </select>
                  </div>
                  <button onClick={omniScenes.length > 0 ? generateOmniBatch : generateOmniFlash} disabled={loadingScenes || loadingOmni || loadingOmniBatch || mergingBatch || (omniScenes.length > 0 ? false : (omniMode === 'narasi' || omniMode === 'dracin') ? true : !omniIdea.trim())} className="w-full mt-3 py-3 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 font-bold rounded-xl flex items-center justify-center gap-2 transition-all">
                    {loadingOmniBatch || loadingOmni ? <Loader2 className="w-5 h-5 animate-spin" /> : <Video className="w-5 h-5" />}
                    {loadingOmniBatch ? 'Membuat video per scene…' : loadingOmni ? 'Membuat video di Google…' : omniScenes.length > 0 ? `Buat Video ${omniScenes.length} Scene · ${omniScenes.length * 15} Detik — Gabung Otomatis` : omniMode === 'narasi' ? 'Buat Narasi & Prompt dulu untuk membuat video' : omniMode === 'dracin' ? 'Buat Judul & Narasi Dracin dulu untuk membuat video' : 'Buat Video Omni Flash · 15 Detik'}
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
                  {(loadingOmniBatch || mergingBatch) && <div role="status" aria-live="polite" className="mt-4 bg-indigo-50 border border-indigo-100 rounded-xl p-4 text-sm text-indigo-800"><p className="font-bold flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{omniBatchStatus || 'Memproses…'}</p><p className="text-xs mt-2 leading-relaxed">Generate berurutan per scene; tiap scene = 1 potongan saldo. Setelah semua jadi, video digabung otomatis via ffmpeg. Biarkan tab terbuka.</p></div>}
                  <div className="mt-4 text-xs text-slate-500 leading-relaxed space-y-2">
                    <p>Video dibuat lewat <strong>relay NexaBot</strong> dengan kunci server; biayanya dipotong dari saldo NexaBot Anda per video (gratis bila paket Unlimited / admin). Di mode Dracin, suara tokoh tiap scene juga dibuat lewat NexaBot TTS (1 potongan saldo per scene, di luar potongan video) — kuota Google tidak dipakai untuk voice over Dracin. Jika narasi scene sudah dibuat, tombol utama otomatis membuat 1 video per scene berurutan lalu menggabungkannya jadi satu video (N × 15 detik) via ffmpeg — gagal di satu scene tidak menggagalkan scene lain; saldo scene gagal dikembalikan otomatis. API key Gemini tidak perlu diisi — narasi &amp; prompt scene disusun lewat <button onClick={() => { loadAiStatus(); setAiSettingsOpen(true); }} className="text-indigo-600 font-bold hover:text-indigo-800">relay server</button> dengan kunci milik admin (kuota harian per member).</p>
                    <p>Setiap pembuatan video meminta konfirmasi dan memotong saldo satu kali; bila gagal, saldo dikembalikan otomatis. Hasil disimpan permanen di server. <a href="https://nexabot.id/api-docs" target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-bold hover:text-indigo-800">Dokumentasi NexaBot ↗</a></p>
                  </div>
                </div>

                {loadingScenes && <div role="status" aria-live="polite" className="bg-indigo-50 border border-indigo-100 rounded-xl p-4 text-sm text-indigo-800"><p className="font-bold flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{loadingDracinContinue ? `Membuat Episode ${dracinEpisode + 1} dari cliffhanger Episode ${dracinEpisode} — cerita nyambung, bukan seri baru.` : omniMode === 'dracin' ? `Menyusun dialog dan prompt ${omniSceneCount} scene…` : `Menyusun narasi dan prompt ${omniSceneCount} scene…`} <span className="font-semibold text-indigo-600">{omniStatus}</span></p><p className="text-xs mt-2 leading-relaxed">{loadingDracinContinue ? 'Judul dan karakter tetap sama; tiap scene adalah dialog yang dibicarakan tokohnya. Setelah scene jadi, buat videonya per scene seperti biasa.' : omniMode === 'dracin' ? 'Hanya dialog dan prompt yang dibuat di sini; setelah jadi, tekan tombol video di atas — setiap scene dibuat jadi 1 video (15 detik, NexaBot) lalu digabung otomatis jadi satu video (N × 15 detik) via ffmpeg.' : 'Hanya narasi dan prompt yang dibuat di sini; setelah jadi, tekan tombol video di atas — setiap scene dibuat jadi 1 video (15 detik, NexaBot) lalu digabung otomatis jadi satu video (N × 15 detik) via ffmpeg.'}</p></div>}

                {omniScenes.length > 0 && <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm anim-fade-in-up" aria-label="Narasi dan prompt per scene">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2"><Check className="w-5 h-5 text-emerald-600" /> {omniScenes.length} scene siap dicopy</h3>
                      <p className="text-xs text-slate-500 mt-1">{omniScenesSource === 'narasi' ? 'Prompt video sengaja tanpa suara bawaan model; suara narator tetap ditambahkan otomatis saat video dibuat dari halaman ini.' : omniScenesSource === 'dracin' ? 'Prompt video sengaja tanpa suara bawaan model; dialog tiap scene dibacakan suara tokoh yang berbicara saat video dibuat dari halaman ini.' : 'Copy narasi & prompt, lalu generate videonya di ARKX Studio dengan NexaBot.'}</p>
                      <p className="text-xs text-slate-500 mt-1">Gaya animasi: <strong className="text-slate-800">{globalPromptStyle}</strong>{omniScenesSource === 'narasi' && omniTema ? <> · Tema terdeteksi: <strong className="text-slate-800">{omniTema}</strong></> : null}{omniScenesSource === 'dracin' && omniTema ? <> · Judul Dracin: <strong className="text-slate-800">{omniTema}</strong> · Ep {dracinEpisode}</> : null}{omniScenesSource === 'narasi' ? <> · Suara narator tetap: <strong className="text-slate-800">{omniNarasiVoice} · natural</strong></> : null}{omniScenesSource === 'dracin' ? <> · Dialog per tokoh, tanpa narator · Suara tokoh: <strong className="text-slate-800">{dracinBible.tokoh.map((t) => `${t.nama} (${t.suara})`).join(', ')}</strong></> : null}</p>
                    </div>
                    <CopyButton
                      text={omniScenes.map(s2 => `Scene ${s2.scene} (${s2.role} · 15 detik)${s2.speaker ? `\nPembicara: ${s2.speaker}` : ''}\n${omniScenesSource === 'dracin' ? 'Dialog' : 'Narasi'}: ${s2.voiceover}\nVisual: ${s2.visual}\nVideo Prompt: ${s2.video_prompt}`).join('\n\n---\n\n')}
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
                            {scene.speaker ? <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 bg-emerald-50 border border-emerald-100 rounded px-2 py-0.5">{scene.speaker}</span> : null}
                            <span className="text-xs text-slate-500">15 detik</span>
                          </div>
                          <CopyButton
                            text={`Scene ${scene.scene} (${scene.role} · 15 detik)${scene.speaker ? `\nPembicara: ${scene.speaker}` : ''}\n${omniScenesSource === 'dracin' ? 'Dialog' : 'Narasi'}: ${scene.voiceover}\nVisual: ${scene.visual}\nVideo Prompt: ${scene.video_prompt}`}
                            label={`Copy Scene ${scene.scene}`}
                            className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl"
                          />
                        </div>
                        <div className="p-4 grid gap-3">
                          <div>
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block mb-1">{omniScenesSource === 'dracin' ? 'Dialog' : 'Narasi / Voiceover'}</span>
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
                      <p className="text-xs text-slate-500 mt-1">{omniBatch.length} scene · {omniBatch.length * 15} detik bila digabung · 1 video = 1 potongan saldo NexaBot · gagal = otomatis kembali.{omniBatchVoice ? <> Suara narator tetap: <strong className="text-slate-800">{omniBatchVoice} · natural</strong> untuk semua scene.</> : null}{omniScenesSource === 'dracin' ? <> Suara tokoh: <strong className="text-slate-800">{dracinBible.tokoh.map((t) => `${t.nama} (${t.suara})`).join(', ')}</strong>.</> : null}</p>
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
                            : <p className="text-xs text-slate-500 truncate">{b.status === 'done' ? `Job ${b.jobId || ''} · selesai` : b.status === 'running' ? 'Sedang dibuat NexaBot…' : 'Menunggu giliran…'}</p>}
                        </div>
                        {b.status === 'done' && b.url && <a href={b.url} download={`arkx-health-scene-${b.scene}.mp4`} className="text-xs font-bold text-indigo-600 hover:text-indigo-800 shrink-0">Unduh MP4</a>}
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
                      <p className="text-[11px] text-emerald-800/80 mt-2">Hasil gabungan tersimpan sementara di memori browser — unduh sebelum menutup tab.</p>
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
                {omniScenesSource === 'dracin' && omniScenes.length > 0 && omniMerged && dracinBisaLanjut && !loadingScenes && !loadingOmniBatch && !mergingBatch && (
                  <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm anim-fade-in-up" aria-label="Lanjut episode Dracin berikutnya">
                    <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2"><Video className="w-5 h-5 text-indigo-600" /> Episode {dracinEpisode} selesai — {dracinBible.judul || 'Dracin'}</h3>
                    {dracinEpisodeTerakhir && (
                      <div className="mt-3 text-sm text-slate-600 leading-relaxed">
                        <p><strong className="text-slate-800">Ringkasan:</strong> {dracinEpisodeTerakhir.ringkasan}</p>
                        <p className="mt-1"><strong className="text-slate-800">Cliffhanger:</strong> {dracinEpisodeTerakhir.cliffhanger}</p>
                      </div>
                    )}
                    <p className="text-xs text-slate-500 mt-3 leading-relaxed">Episode baru selalu 6 scene · 90 detik, melanjutkan cliffhanger di atas. Judul, karakter, gaya, foto, dan suara tetap sama. Episode baru = 6 potongan saldo NexaBot. Video episode sebelumnya tidak tersimpan di sini — unduh dulu sebelum lanjut.</p>
                    <div className="mt-4">
                      <label htmlFor="dracin-arah" className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Arah Lanjutan (opsional)</label>
                      <input id="dracin-arah" type="text" value={dracinArahLanjutan} onChange={e => setDracinArahLanjutan(e.target.value)} disabled={loadingDracinContinue || loadingScenes} maxLength={MAKS_ARAH_LANJUTAN} placeholder="Contoh: fokus ke rahasia masa lalu, atau tokoh X muncul (kosong = lanjut dari cliffhanger)" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-slate-900 font-medium placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400" />
                      <p className="text-[11px] text-slate-400 mt-1">Kosong = Gemini lanjutkan sendiri dari cliffhanger. Maks {MAKS_ARAH_LANJUTAN} karakter.</p>
                    </div>
                    <label className="mt-4 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 cursor-pointer">
                      <input type="checkbox" checked={dracinAutoLanjut} onChange={e => void aktifkanAutoLanjutDracin(e.target.checked)} disabled={loadingDracinContinue || loadingScenes} className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" />
                      <span>
                        <span className="block text-sm font-bold text-slate-800">Lanjutkan cerita ke Episode {dracinEpisode + 1} otomatis</span>
                        <span className="block text-[11px] text-slate-500 leading-relaxed mt-0.5">Begitu dinyalakan, Episode {dracinEpisode + 1} langsung dibuat dari cliffhanger Episode {dracinEpisode} — tanpa tekan tombol. Hanya 1 episode otomatis per nyala; episode berikutnya butuh aksi kamu lagi.</span>
                      </span>
                    </label>
                    <button onClick={() => void generateDracinContinue()} disabled={loadingDracinContinue || loadingScenes || !dracinHistory || !dracinBisaLanjut} className="mt-4 w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-md shadow-indigo-600/20 active:scale-95">
                      {loadingDracinContinue ? <Loader2 className="w-5 h-5 animate-spin" /> : <Video className="w-5 h-5" />}
                      {loadingDracinContinue ? `Membuat Episode ${dracinEpisode + 1} dari cliffhanger Episode ${dracinEpisode}...` : `Lanjut Episode Berikutnya (Ep ${dracinEpisode + 1} · 6 scene · 90 detik)`}
                    </button>
                  </section>
                )}

                {omniVideo && <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm anim-fade-in-up" aria-label="Hasil video Omni Flash">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
                    <div><h3 className="text-lg font-bold text-slate-900 flex items-center gap-2"><Check className="w-5 h-5 text-emerald-600" /> Video Omni Flash siap</h3><p className="text-xs text-slate-500 mt-1">15 detik · {omniVideo.aspectRatio} · MP4 · 720p</p></div>
                    <a href={omniVideo.url} download="arkx-omni-flash-15-detik.mp4" className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm px-5 py-3 rounded-xl"><Video className="w-4 h-4" /> Unduh MP4</a>
                  </div>
                  <div className="rounded-xl overflow-hidden bg-slate-900 border border-slate-200 flex justify-center"><video src={omniVideo.url} controls playsInline preload="metadata" aria-label="Video Omni Flash 15 detik" className="w-full max-h-[560px]" /></div>
                  <p className="text-xs text-slate-500 mt-4 leading-relaxed">Unduh sebelum menutup tab atau membuat video baru. Hasil sementara berada di memori browser, bukan galeri publik.</p>
                  {omniVideo.interactionId && <p className="text-xs text-slate-400 mt-2 break-all">Job ID NexaBot: {omniVideo.interactionId}</p>}
                </section>}

                {omniConfirmOpen && <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={event => { if (event.target === event.currentTarget) setOmniConfirmOpen(false); }}>
                  <section role="dialog" aria-modal="true" aria-labelledby="omni-confirm-title" aria-describedby="omni-confirm-note" className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl p-6 sm:p-8 anim-zoom-in max-h-[90vh] overflow-y-auto">
                    <div className="flex items-start justify-between gap-4 mb-4"><h3 id="omni-confirm-title" className="text-xl font-bold text-slate-900">Konfirmasi generasi video</h3><button onClick={() => setOmniConfirmOpen(false)} aria-label="Tutup konfirmasi" className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"><X className="w-5 h-5" /></button></div>
                    <p id="omni-confirm-note" className="text-sm text-slate-600 leading-relaxed mb-5">{omniConfirmMode === 'batch'
                      ? <>Anda akan membuat <strong>{omniScenes.length} video (1 video per scene, masing-masing 15 detik)</strong> lewat NexaBot, lalu menggabungkannya otomatis jadi <strong>satu video {omniScenes.length * 15} detik</strong> via ffmpeg. Biaya dipotong dari <strong>saldo NexaBot</strong> Anda <strong>per video</strong> (gratis bila paket Unlimited / admin) dan dikembalikan otomatis untuk scene yang gagal.{omniScenesSource === 'narasi' ? <> Voice-over memakai <strong>satu suara natural yang sama ({omniNarasiVoice})</strong> untuk semua scene dan memakai kuota AI harian per scene; tidak ada potongan saldo NexaBot tambahan untuk suara.</> : omniScenesSource === 'dracin' ? <> Dialog tiap scene dibacakan suara tokoh yang berbicara ({dracinBible.tokoh.map((t) => `${t.nama}: ${t.suara}`).join(', ')}) — tanpa narator — lewat NexaBot TTS: 1 potongan saldo NexaBot per scene untuk suara, di luar potongan video.</> : null}</>
                      : <>Anda akan membuat <strong>satu video 15 detik</strong> lewat NexaBot. Biaya dipotong dari <strong>saldo NexaBot</strong> Anda (gratis bila paket Unlimited aktif) dan dikembalikan otomatis bila gagal.</>}
                    </p>
                    <dl className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-sm mb-5"><div className="flex justify-between gap-3"><dt className="text-slate-500">Model</dt><dd className="font-bold text-slate-800 text-xs">NexaBot · Omni Flash 1.2</dd></div><div className="flex justify-between gap-3"><dt className="text-slate-500">Output</dt><dd className="font-bold text-slate-800">{omniConfirmMode === 'batch' ? `${omniScenes.length} video · ${omniScenes.length * 15} detik (digabung jadi 1)` : '1 video · 15 detik'}</dd></div><div className="flex justify-between gap-3"><dt className="text-slate-500">Format</dt><dd className="font-bold text-slate-800">{omniAspectRatio} · 720p</dd></div>{omniConfirmMode === 'batch' && omniScenesSource === 'narasi' ? <div className="flex justify-between gap-3"><dt className="text-slate-500">Suara narator</dt><dd className="font-bold text-slate-800">{omniNarasiVoice} · natural · tetap</dd></div> : null}{omniConfirmMode === 'batch' && omniScenesSource === 'dracin' ? <div className="flex justify-between gap-3"><dt className="text-slate-500">Dialog dracin</dt><dd className="font-bold text-slate-800">{dracinBible.tokoh.map((t) => `${t.nama}: ${t.suara}`).join(' · ')} · tanpa narator</dd></div> : null}</dl>
                    <p className="text-xs text-slate-500 leading-relaxed mb-6">Topik dikirim ke NexaBot memakai kunci server. Tidak ada permintaan sebelum Anda menekan tombol lanjut di bawah, dan submit tidak diulang otomatis setelah job terbentuk.</p>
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
              <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-4 text-xs text-indigo-800 leading-relaxed">Prompt dan file yang Anda proses dikirim lewat relay server ke Google Gemini (kunci milik server, kuota dihitung per member per hari). Video dibuat oleh NexaBot memakai saldo NexaBot Anda.</div>
              <div className="flex flex-wrap gap-3 pt-2"><button type="submit" className="flex-1 px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl">Simpan model</button><button type="button" onClick={() => setAiSettingsOpen(false)} className="px-4 py-3 border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 font-semibold">Tutup</button></div>
            </form>
          </section>
        </div>
      )}
    </>
  );
};

export default function App() {
  return <><CustomStyles /><HealthAnimTool /></>;
}
