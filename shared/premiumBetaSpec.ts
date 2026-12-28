/**
 * Katalog Premium Beta Nexabot — snapshot GET /api/v1/premium/options
 * (publik, otoritatif) diambil 2026-12-28. 54 model di luar nexavids,
 * semuanya flat 0,75 Premium Credit/video upstream. Mode/rasio/resolusi/
 * durasi per model persis options; jangan hardcode tebakan di tempat lain.
 * Perbarui file ini dari options bila katalog upstream berubah.
 */
export interface PremiumBetaModel {
  id: string
  label: string
  modes: string[]
  aspectRatios: string[]
  resolutions: string[]
  durationMin: number | null
  durationMax: number | null
  durationDefault: number | null
  durationMaxByResolution: Record<string, number> | null
  durationMaxByMode: Record<string, number> | null
  /** Batas durasi per resolusi+rasio, mis. Seedance 480p 4:3 maks 13. */
  durationMaxByAspect: Record<string, Record<string, number>> | null
  /** Mode yang menolak aspect_ratio (rasio mengikuti media sumber). */
  aspectUnavailableModes: string[]
  /** required | optional | empty (avatar HeyGen prompt harus kosong). */
  promptMode: string
  promptMaxChars: number
  maxImages: number
  maxVideos: number
  maxAudios: number
  /** Batas total media referensi gabungan, null = tanpa batas total. */
  maxRefTotal: number | null
  special: string | null
}

export const PREMIUM_BETA_MODELS: PremiumBetaModel[] = [
 {
  "id": "wan3-beta",
  "label": "WAN 3.0 Beta",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "auto",
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4"
  ],
  "resolutions": [
   "480p",
   "720p",
   "1080p"
  ],
  "durationMin": 2,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 29,
   "720p": 14,
   "1080p": 7
  },
  "durationMaxByMode": {
   "r2v": 15
  },
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 20000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "wan3-prime-beta",
  "label": "WAN 3.0 Prime Beta",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "auto",
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4"
  ],
  "resolutions": [
   "480p",
   "720p",
   "1080p"
  ],
  "durationMin": 2,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 21,
   "720p": 10,
   "1080p": 5
  },
  "durationMaxByMode": {
   "r2v": 15
  },
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 20000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "happywan-beta",
  "label": "HappyWan 1.0 Beta",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "auto",
   "21:9",
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4"
  ],
  "resolutions": [
   "480p",
   "720p",
   "1080p"
  ],
  "durationMin": 2,
  "durationMax": 45,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 29,
   "720p": 14,
   "1080p": 7
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 25000,
  "maxImages": 50,
  "maxVideos": 10,
  "maxAudios": 10,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "happywan-prime-beta",
  "label": "HappyWan Prime Beta",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "auto",
   "21:9",
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4"
  ],
  "resolutions": [
   "480p",
   "720p",
   "1080p"
  ],
  "durationMin": 2,
  "durationMax": 45,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 21,
   "720p": 10,
   "1080p": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 25000,
  "maxImages": 50,
  "maxVideos": 10,
  "maxAudios": 10,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "alibaba_happy_horse_v1",
  "label": "Happyhorse 1.0",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "3:4",
   "4:3",
   "4:5",
   "5:4",
   "1:1"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 3,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 11,
   "1080p": 6
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 5000,
  "maxImages": 9,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": 9,
  "special": null
 },
 {
  "id": "alibaba_happy_horse_v1_1",
  "label": "Happyhorse 1.1",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "3:4",
   "4:3",
   "4:5",
   "5:4",
   "1:1",
   "21:9"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 3,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 10,
   "1080p": 8
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 5000,
  "maxImages": 9,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": 9,
  "special": null
 },
 {
  "id": "alibaba_wan_2_7",
  "label": "WAN 2.7",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 2,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 14,
   "1080p": 9
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 5000,
  "maxImages": 5,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": 5,
  "special": null
 },
 {
  "id": "fal_ltx_2_3",
  "label": "LTX 2.3",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "auto",
   "16:9",
   "9:16"
  ],
  "resolutions": [
   "1080p",
   "1440p",
   "2160p"
  ],
  "durationMin": 6,
  "durationMax": 10,
  "durationDefault": 6,
  "durationMaxByResolution": {
   "1080p": 10,
   "1440p": 10,
   "2160p": 6
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 5000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "fal_pixverse_c1",
  "label": "PixVerse C1",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "4:3",
   "1:1",
   "3:4",
   "9:16",
   "2:3",
   "3:2",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "360p",
   "720p",
   "1080p"
  ],
  "durationMin": 1,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "360p": 15,
   "720p": 15,
   "1080p": 11
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 2048,
  "maxImages": 7,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": 7,
  "special": null
 },
 {
  "id": "fal_pixverse_v6",
  "label": "PixVerse V6",
  "modes": [
   "i2v"
  ],
  "aspectRatios": [
   "16:9",
   "4:3",
   "1:1",
   "3:4",
   "9:16",
   "2:3",
   "3:2",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "360p",
   "720p",
   "1080p"
  ],
  "durationMin": 1,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "360p": 15,
   "720p": 15,
   "1080p": 12
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 2048,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "flux_3",
  "label": "FLUX 3",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 5,
  "durationMax": 20,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 8,
   "1080p": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "flux_3_1_video",
  "label": "FLUX 3.1",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "720p",
   "1080p",
   "2k"
  ],
  "durationMin": 5,
  "durationMax": 20,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 16,
   "1080p": 8,
   "2k": 6
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4096,
  "maxImages": 8,
  "maxVideos": 3,
  "maxAudios": 3,
  "maxRefTotal": 8,
  "special": null
 },
 {
  "id": "flux_3_max",
  "label": "FLUX 3 Max",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 5,
  "durationMax": 20,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 8,
   "1080p": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "grok_imagine_video",
  "label": "Grok Imagine Video",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "1:1",
   "16:9",
   "9:16",
   "4:3",
   "3:4",
   "3:2",
   "2:3"
  ],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 14,
   "720p": 14
  },
  "durationMaxByMode": {
   "r2v": 10
  },
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4096,
  "maxImages": 7,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": 7,
  "special": null
 },
 {
  "id": "grok_imagine_video_1_5",
  "label": "Grok Imagine Video 1.5",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "auto",
   "1:1",
   "16:9",
   "9:16",
   "4:3",
   "3:4",
   "3:2",
   "2:3"
  ],
  "resolutions": [
   "480p",
   "720p",
   "1080p"
  ],
  "durationMin": 1,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 15,
   "720p": 15,
   "1080p": 15
  },
  "durationMaxByMode": {
   "r2v": 10
  },
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4096,
  "maxImages": 7,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": 7,
  "special": null
 },
 {
  "id": "happywan_1_0_prime_video_extended",
  "label": "HappyWan Prime — Extend",
  "modes": [
   "extend"
  ],
  "aspectRatios": [],
  "resolutions": [
   "480p",
   "720p",
   "1080p"
  ],
  "durationMin": 2,
  "durationMax": 45,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 20,
   "720p": 9,
   "1080p": 3
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 25000,
  "maxImages": 50,
  "maxVideos": 1,
  "maxAudios": 10,
  "maxRefTotal": null,
  "special": "extend"
 },
 {
  "id": "happywan_1_0_video_extended",
  "label": "HappyWan — Extend",
  "modes": [
   "extend"
  ],
  "aspectRatios": [],
  "resolutions": [
   "480p",
   "720p",
   "1080p"
  ],
  "durationMin": 2,
  "durationMax": 45,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 27,
   "720p": 12,
   "1080p": 4
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 25000,
  "maxImages": 50,
  "maxVideos": 1,
  "maxAudios": 10,
  "maxRefTotal": null,
  "special": "extend"
 },
 {
  "id": "heygen_avatar_5",
  "label": "HeyGen Avatar 5",
  "modes": [
   "avatar"
  ],
  "aspectRatios": [
   "auto",
   "16:9",
   "9:16",
   "4:5",
   "5:4",
   "1:1"
  ],
  "resolutions": [
   "720p",
   "1080p",
   "4k"
  ],
  "durationMin": null,
  "durationMax": null,
  "durationDefault": null,
  "durationMaxByResolution": {
   "720p": 29,
   "1080p": 29,
   "4k": 21
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "empty",
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1,
  "maxRefTotal": null,
  "special": "avatar"
 },
 {
  "id": "heygen_avatar_6",
  "label": "HeyGen Avatar 6",
  "modes": [
   "avatar"
  ],
  "aspectRatios": [],
  "resolutions": [
   "1080p",
   "2k"
  ],
  "durationMin": null,
  "durationMax": null,
  "durationDefault": null,
  "durationMaxByResolution": {
   "1080p": 14,
   "2k": 10
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "empty",
  "promptMaxChars": 1200,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1,
  "maxRefTotal": null,
  "special": "avatar"
 },
 {
  "id": "heygen_avatar_6_turbo",
  "label": "HeyGen Avatar 6 Turbo",
  "modes": [
   "avatar"
  ],
  "aspectRatios": [],
  "resolutions": [
   "1080p",
   "2k"
  ],
  "durationMin": null,
  "durationMax": null,
  "durationDefault": null,
  "durationMaxByResolution": {
   "1080p": 29,
   "2k": 16
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "empty",
  "promptMaxChars": 1200,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1,
  "maxRefTotal": null,
  "special": "avatar"
 },
 {
  "id": "heygen_video_1",
  "label": "HeyGen Video 1.0",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "480p",
   "768p",
   "1080p",
   "2k"
  ],
  "durationMin": 5,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 30,
   "768p": 30,
   "1080p": 14,
   "2k": 14
  },
  "durationMaxByMode": {
   "r2v": 15
  },
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 16000,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3,
  "maxRefTotal": 12,
  "special": null
 },
 {
  "id": "kling_ai_v3",
  "label": "Kling V3",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1"
  ],
  "resolutions": [
   "720p · Std",
   "1080p · Pro"
  ],
  "durationMin": 4,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p · Std": 11,
   "1080p · Pro": 8
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 2500,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "kling_ai_v3_motion_control",
  "label": "Kling V3 Motion Control",
  "modes": [
   "motion"
  ],
  "aspectRatios": [],
  "resolutions": [
   "720p · Std"
  ],
  "durationMin": null,
  "durationMax": null,
  "durationDefault": null,
  "durationMaxByResolution": {
   "720p · Std": null
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 2500,
  "maxImages": 1,
  "maxVideos": 1,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": "motion"
 },
 {
  "id": "kling_ai_v3_turbo",
  "label": "Kling V3 Turbo",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 4,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 13,
   "1080p": 10
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 2500,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "kling_v3_omni",
  "label": "Kling 3.0 Omni",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1"
  ],
  "resolutions": [
   "720p",
   "1080p",
   "4k"
  ],
  "durationMin": 3,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 13,
   "1080p": 10,
   "4k": 3
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 2500,
  "maxImages": 7,
  "maxVideos": 1,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "kling_v4",
  "label": "Kling 4.0",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "21:9",
   "16:9",
   "4:3",
   "1:1",
   "3:4",
   "9:16",
   "auto"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 3,
  "durationMax": 30,
  "durationDefault": 10,
  "durationMaxByResolution": {
   "720p · SDR": 9,
   "1080p · SDR": 6,
   "1080p · HDR": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 11000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "kling_v4_5_preview",
  "label": "Kling 4.5 Preview",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "21:9",
   "16:9",
   "4:3",
   "1:1",
   "3:4",
   "9:16"
  ],
  "resolutions": [
   "480p",
   "1080p"
  ],
  "durationMin": 3,
  "durationMax": 45,
  "durationDefault": 10,
  "durationMaxByResolution": {
   "480p": 22,
   "1080p": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 22000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "kling_v4_flash",
  "label": "Kling 4.0 Flash",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "21:9",
   "16:9",
   "4:3",
   "1:1",
   "3:4",
   "9:16",
   "auto"
  ],
  "resolutions": [
   "720p"
  ],
  "durationMin": 3,
  "durationMax": 20,
  "durationDefault": 10,
  "durationMaxByResolution": {
   "720p": 15
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 11000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "luma_ray_3_2",
  "label": "Luma Ray 3.2",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "9:16",
   "3:4",
   "1:1",
   "4:3",
   "16:9",
   "21:9"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 5,
  "durationMax": 10,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 10,
   "1080p": 5
  },
  "durationMaxByMode": {
   "i2v": 5
  },
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "magi_2",
  "label": "MAGI-2",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "auto",
   "21:9",
   "16:9",
   "4:3",
   "1:1",
   "3:4",
   "9:16"
  ],
  "resolutions": [
   "1080p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "1080p": 18
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 15000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5,
  "maxRefTotal": 20,
  "special": null
 },
 {
  "id": "minimax_hailuo_v3",
  "label": "MiniMax H3",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "768p",
   "2k"
  ],
  "durationMin": 4,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "768p": 15,
   "2k": 11
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 7000,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "minimax_hailuo_v3_fast",
  "label": "MiniMax H3 Fast",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9"
  ],
  "resolutions": [
   "480p",
   "768p"
  ],
  "durationMin": 5,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 15,
   "768p": 15
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 7000,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "minimax_hailuo_v3_max",
  "label": "MiniMax H3 Max",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9"
  ],
  "resolutions": [
   "480p",
   "768p"
  ],
  "durationMin": 5,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 15,
   "768p": 15
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 7000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "minimax_hailuo_v3_max_turbo",
  "label": "MiniMax H3 Max Turbo",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9"
  ],
  "resolutions": [
   "480p",
   "768p"
  ],
  "durationMin": 5,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 15,
   "768p": 15
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 7000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "mischief_1",
  "label": "Mischief 1",
  "modes": [
   "i2v"
  ],
  "aspectRatios": [],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 3,
  "durationMax": 5,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 5,
   "720p": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 2000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "muse_video_2",
  "label": "Muse Video 2",
  "modes": [
   "t2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "4:3",
   "3:4",
   "1:1",
   "21:9"
  ],
  "resolutions": [
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 10,
  "durationMaxByResolution": {
   "720p": 18
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 32000,
  "maxImages": 20,
  "maxVideos": 5,
  "maxAudios": 5,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "pika_h3_flex",
  "label": "Pika H3 Flex",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "auto",
   "21:9",
   "16:9",
   "3:2",
   "4:3",
   "5:4",
   "1:1",
   "4:5",
   "3:4",
   "2:3",
   "9:16"
  ],
  "resolutions": [
   "480p",
   "768p",
   "1080p",
   "2k",
   "4k"
  ],
  "durationMin": 5,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 15,
   "768p": 15,
   "1080p": 15,
   "2k": 15,
   "4k": 15
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 8000,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3,
  "maxRefTotal": 12,
  "special": null
 },
 {
  "id": "pika_v2_5",
  "label": "Pika 2.5",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 5,
  "durationMax": 5,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 5,
   "1080p": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "pix_verse_v7",
  "label": "PixVerse V7",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "4:3",
   "3:2",
   "21:9",
   "1:1",
   "9:16",
   "3:4",
   "2:3",
   "auto"
  ],
  "resolutions": [
   "480p",
   "720p",
   "1080p",
   "2k"
  ],
  "durationMin": 3,
  "durationMax": 60,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 40,
   "720p": 20,
   "1080p": 10,
   "2k": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 20000,
  "maxImages": 30,
  "maxVideos": 5,
  "maxAudios": 5,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "runway_gen_4_5",
  "label": "Runway Gen-4.5",
  "modes": [
   "t2v",
   "i2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16"
  ],
  "resolutions": [
   "720p"
  ],
  "durationMin": 2,
  "durationMax": 10,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 10
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 1000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "seedance_two_point_zero",
  "label": "Seedance 2.0",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9"
  ],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 15,
   "720p": 9
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4805,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3,
  "maxRefTotal": 9,
  "special": null
 },
 {
  "id": "seedance_v2_5",
  "label": "Seedance 2.5",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 14,
   "720p": 8
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": {
   "480": {
    "4:3": 13,
    "3:4": 13,
    "21:9": 13
   }
  },
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 14805,
  "maxImages": 30,
  "maxVideos": 10,
  "maxAudios": 10,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "seedance_v2_5_flash",
  "label": "Seedance 2.5 Flash",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 21,
   "720p": 9
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": {
   "480": {
    "4:3": 20,
    "3:4": 20,
    "21:9": 20
   }
  },
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 14805,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "seedance_v2_5_flash_video_extended",
  "label": "Seedance 2.5 Flash — Extend",
  "modes": [
   "extend"
  ],
  "aspectRatios": [],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 20,
   "720p": 9
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 14805,
  "maxImages": 10,
  "maxVideos": 1,
  "maxAudios": 5,
  "maxRefTotal": null,
  "special": "extend"
 },
 {
  "id": "seedance_v2_5_video_extended",
  "label": "Seedance 2.5 — Extend",
  "modes": [
   "extend"
  ],
  "aspectRatios": [],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 19,
   "720p": 6
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 14805,
  "maxImages": 30,
  "maxVideos": 1,
  "maxAudios": 10,
  "maxRefTotal": null,
  "special": "extend"
 },
 {
  "id": "seedance_v2_6",
  "label": "Seedance 2.6",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 14805,
  "maxImages": 30,
  "maxVideos": 10,
  "maxAudios": 10,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "seedance_v2_6_flash",
  "label": "Seedance 2.6 Flash",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9",
   "auto"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 17,
   "1080p": 8
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [
   "i2v"
  ],
  "promptMode": "required",
  "promptMaxChars": 14805,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5,
  "maxRefTotal": null,
  "special": null
 },
 {
  "id": "seedance_v2_6_video_extended",
  "label": "Seedance 2.6 — Extend",
  "modes": [
   "extend"
  ],
  "aspectRatios": [],
  "resolutions": [
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 30,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 14805,
  "maxImages": 30,
  "maxVideos": 1,
  "maxAudios": 10,
  "maxRefTotal": null,
  "special": "extend"
 },
 {
  "id": "seedance_v2_fast",
  "label": "Seedance 2.0 Fast",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9"
  ],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 15,
   "720p": 11
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4805,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3,
  "maxRefTotal": 9,
  "special": null
 },
 {
  "id": "seedance_v2_mini",
  "label": "Seedance 2.0 Mini",
  "modes": [
   "t2v",
   "i2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4",
   "21:9"
  ],
  "resolutions": [
   "480p",
   "720p"
  ],
  "durationMin": 4,
  "durationMax": 15,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "480p": 15,
   "720p": 15
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 4805,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3,
  "maxRefTotal": 9,
  "special": null
 },
 {
  "id": "veed_fabric_2_0",
  "label": "VEED Fabric 2.0",
  "modes": [
   "avatar"
  ],
  "aspectRatios": [],
  "resolutions": [
   "720p",
   "1080p",
   "2k"
  ],
  "durationMin": null,
  "durationMax": null,
  "durationDefault": null,
  "durationMaxByResolution": {
   "720p": 14,
   "1080p": 9,
   "2k": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "optional",
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1,
  "maxRefTotal": null,
  "special": "avatar"
 },
 {
  "id": "veed_fabric_h3",
  "label": "VEED Fabric H3",
  "modes": [
   "avatar"
  ],
  "aspectRatios": [],
  "resolutions": [
   "768p",
   "1080p",
   "2k"
  ],
  "durationMin": null,
  "durationMax": null,
  "durationDefault": null,
  "durationMaxByResolution": {
   "768p": 11,
   "1080p": 7,
   "2k": 5
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "optional",
  "promptMaxChars": 2000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1,
  "maxRefTotal": null,
  "special": "avatar"
 },
 {
  "id": "videogen_script_to_video",
  "label": "VideoGen Script to Video",
  "modes": [
   "t2v",
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1"
  ],
  "resolutions": [
   "720p",
   "1080p"
  ],
  "durationMin": null,
  "durationMax": null,
  "durationDefault": null,
  "durationMaxByResolution": {
   "720p": null,
   "1080p": null
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 3000,
  "maxImages": 10,
  "maxVideos": 3,
  "maxAudios": 0,
  "maxRefTotal": null,
  "special": "script"
 },
 {
  "id": "vidu_q4",
  "label": "Vidu Q4",
  "modes": [
   "r2v"
  ],
  "aspectRatios": [
   "16:9",
   "9:16",
   "1:1",
   "4:3",
   "3:4"
  ],
  "resolutions": [
   "720p",
   "1080p",
   "2k",
   "4k"
  ],
  "durationMin": 3,
  "durationMax": 16,
  "durationDefault": 5,
  "durationMaxByResolution": {
   "720p": 15,
   "1080p": 12,
   "2k": 7,
   "4k": 3
  },
  "durationMaxByMode": null,
  "durationMaxByAspect": null,
  "aspectUnavailableModes": [],
  "promptMode": "required",
  "promptMaxChars": 5000,
  "maxImages": 12,
  "maxVideos": 0,
  "maxAudios": 3,
  "maxRefTotal": null,
  "special": null
 }
]

export function premiumBetaModel(id: string | null | undefined): PremiumBetaModel | null {
  return PREMIUM_BETA_MODELS.find((m) => m.id === String(id || '')) || null
}

/** Nama tagih member: premiumbeta_<id>_<mode> (Rp1.000 flat). */
export function premiumBetaBillingName(id: string, mode: string): string {
  return `premiumbeta_${id}_${mode}`
}

export function parsePremiumBetaBillingName(name: string | null | undefined): { model: PremiumBetaModel; mode: string } | null {
  const n = String(name || '')
  if (!n.startsWith('premiumbeta_')) return null
  const rest = n.slice('premiumbeta_'.length)
  for (const m of PREMIUM_BETA_MODELS) {
    if (rest.startsWith(`${m.id}_`)) {
      const mode = rest.slice(m.id.length + 1)
      if (m.modes.includes(mode)) return { model: m, mode }
    }
  }
  return null
}

export function isPremiumBetaModelName(name: string | null | undefined): boolean {
  return parsePremiumBetaBillingName(name) !== null
}

/** Durasi maksimum efektif untuk kombinasi mode+resolusi. */
export function premiumBetaDurationMax(m: PremiumBetaModel, mode: string, resolution?: string): number | null {
  let maks = m.durationMax
  const byRes = resolution ? m.durationMaxByResolution?.[resolution] : undefined
  if (typeof byRes === 'number') maks = maks === null ? byRes : Math.min(maks, byRes)
  const byMode = m.durationMaxByMode?.[mode]
  if (typeof byMode === 'number') maks = maks === null ? byMode : Math.min(maks, byMode)
  return maks
}

/** Durasi maksimum efektif termasuk batas per-rasio (Seedance 480p). */
export function premiumBetaDurationMaxPenuh(
  m: PremiumBetaModel, mode: string, resolution?: string, aspectRatio?: string,
): number | null {
  let maks = premiumBetaDurationMax(m, mode, resolution)
  const kunciRes = resolution ? resolution.replace(/p$/i, '') : ''
  const byAspect = aspectRatio
    ? (m.durationMaxByAspect?.[kunciRes]?.[aspectRatio] ?? m.durationMaxByAspect?.[resolution || '']?.[aspectRatio])
    : undefined
  if (typeof byAspect === 'number') maks = maks === null ? byAspect : Math.min(maks, byAspect)
  return maks
}

export interface PremiumBetaInput {
  model?: unknown
  mode?: unknown
  prompt?: unknown
  aspect_ratio?: unknown
  resolution?: unknown
  duration_seconds?: unknown
  duration_sec?: unknown
  duration?: unknown
  images?: unknown
  reference_images?: unknown
  reference_videos?: unknown
  videos?: unknown
  reference_audios?: unknown
  audios?: unknown
}

export type PremiumBetaHasilValidasi =
  | { ok: true; spec: PremiumBetaModel; mode: string; prompt: string; upstreamBody: Record<string, unknown> }
  | { ok: false; error: string }

/**
 * Validasi + bangun body submit upstream Premium Beta dari spec options.
 * Satu sumber kebenaran server+test matriks 54 model: prompt avatar
 * kosong/opsional, aspect tidak dikirim ke mode yang menolaknya, durasi
 * model tanpa durasi (avatar/script) tidak dikirim, batas per-rasio dan
 * total referensi ditegakkan, media wajib per mode (avatar gambar+audio).
 * Pemeriksaan bentuk data URI media tetap di route (batas ukuran).
 */
export function premiumBetaValidasiBody(body: PremiumBetaInput): PremiumBetaHasilValidasi {
  const spec = premiumBetaModel(String(body.model || ''))
  if (!spec) return { ok: false, error: 'Model Premium Beta tidak dikenal — pilih dari katalog Beta.' }
  const mode = String(body.mode || spec.modes[0]).trim().toLowerCase()
  if (!spec.modes.includes(mode)) {
    return { ok: false, error: `${spec.label} hanya mendukung mode ${spec.modes.join('/')}.` }
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (spec.promptMode === 'required' && !prompt) {
    return { ok: false, error: `Prompt ${spec.label} wajib diisi.` }
  }
  if (prompt.length > spec.promptMaxChars) {
    return { ok: false, error: `Prompt ${spec.label} maks ${spec.promptMaxChars} karakter.` }
  }
  const aspectDilarang = spec.aspectUnavailableModes.includes(mode)
  let aspectRatio = typeof body.aspect_ratio === 'string' ? body.aspect_ratio.trim() : ''
  if (!aspectDilarang) {
    if (!aspectRatio) aspectRatio = spec.aspectRatios.find((a) => a !== 'auto') || '16:9'
    if (spec.aspectRatios.length && !spec.aspectRatios.includes(aspectRatio)) {
      return { ok: false, error: `Rasio ${spec.label} harus salah satu: ${spec.aspectRatios.join(', ')}.` }
    }
  }
  // Resolusi kanonis persis options (mis. Kling "720p · Std") — jangan
  // di-lowercase; cocokkan case-insensitive lalu pakai ejaan spec.
  let resolution = typeof body.resolution === 'string' ? body.resolution.trim() : ''
  if (!resolution) resolution = spec.resolutions[0] || ''
  const kanonis = spec.resolutions.find((r) => r.toLowerCase() === resolution.toLowerCase())
  if (kanonis) resolution = kanonis
  if (spec.resolutions.length && !spec.resolutions.includes(resolution)) {
    return { ok: false, error: `Resolusi ${spec.label} harus salah satu: ${spec.resolutions.join(', ')}.` }
  }
  const tanpaDurasi = spec.durationMin === null && spec.durationMax === null && spec.durationDefault === null
  const durMentah = Number(body.duration_seconds ?? body.duration_sec ?? body.duration ?? spec.durationDefault ?? spec.durationMin ?? 5)
  const durMaks = premiumBetaDurationMaxPenuh(spec, mode, resolution || undefined, aspectDilarang ? undefined : aspectRatio)
  if (!tanpaDurasi && (!Number.isFinite(durMentah) || (spec.durationMin !== null && durMentah < spec.durationMin) || (durMaks !== null && durMentah > durMaks))) {
    return { ok: false, error: `Durasi ${spec.label} harus ${spec.durationMin ?? '?'}–${durMaks ?? '?'} detik untuk mode ${mode}${resolution ? ` ${resolution}` : ''}.` }
  }
  const ambil = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const images = ambil(body.images ?? body.reference_images)
  const videos = ambil(body.reference_videos ?? body.videos)
  const audios = ambil(body.reference_audios ?? body.audios)
  if (images.length > Math.max(spec.maxImages, 0)) {
    return { ok: false, error: `${spec.label} menerima maks ${spec.maxImages} gambar.` }
  }
  if (videos.length > Math.max(spec.maxVideos, 0)) {
    return { ok: false, error: `${spec.label} menerima maks ${spec.maxVideos} video.` }
  }
  if (audios.length > Math.max(spec.maxAudios, 0)) {
    return { ok: false, error: `${spec.label} menerima maks ${spec.maxAudios} audio.` }
  }
  if (spec.maxRefTotal !== null && images.length + videos.length + audios.length > spec.maxRefTotal) {
    return { ok: false, error: `${spec.label} menerima maks ${spec.maxRefTotal} media referensi total.` }
  }
  if (['i2v', 'motion', 'avatar'].includes(mode) && images.length < 1) {
    return { ok: false, error: `${spec.label} mode ${mode} butuh minimal 1 gambar.` }
  }
  if (['extend', 'motion', 'v2v'].includes(mode) && videos.length < 1) {
    return { ok: false, error: `${spec.label} mode ${mode} butuh minimal 1 video.` }
  }
  if (mode === 'avatar' && audios.length < 1) {
    return { ok: false, error: `${spec.label} mode avatar butuh 1 audio suara.` }
  }
  if (mode === 'r2v' && images.length + videos.length + audios.length < 1) {
    return { ok: false, error: `${spec.label} mode r2v butuh minimal 1 media referensi.` }
  }
  const upstreamBody: Record<string, unknown> = { model: spec.id, mode }
  if (prompt || spec.promptMode === 'required') upstreamBody.prompt = prompt
  if (!aspectDilarang && aspectRatio) upstreamBody.aspect_ratio = aspectRatio
  if (resolution) upstreamBody.resolution = resolution
  if (!tanpaDurasi) {
    const durationSec = Math.round(durMentah)
    upstreamBody.duration_seconds = durationSec
    upstreamBody.duration_sec = durationSec
    upstreamBody.duration = durationSec
  }
  if (images.length) upstreamBody.images = images
  if (videos.length) upstreamBody.reference_videos = videos
  if (audios.length) upstreamBody.reference_audios = audios
  // Avatar (HeyGen/VEED): roles options adalah sourceImage+sourceAudio —
  // field generik images/reference_audios dibaca upstream sebagai referensi,
  // bukan sumber avatar, jadi job ditolak "butuh 1 gambar dan 1 audio"
  // walau lampiran terpasang (kegagalan live VEED Fabric 2.0 28 Des 2026).
  // Kirim field peran kanonisnya juga.
  if (mode === 'avatar') {
    if (images.length) upstreamBody.source_image = images[0]
    if (audios.length) upstreamBody.source_audio = audios[0]
  }
  return { ok: true, spec, mode, prompt, upstreamBody }
}
