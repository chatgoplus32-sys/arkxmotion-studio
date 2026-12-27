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
  promptMaxChars: number
  maxImages: number
  maxVideos: number
  maxAudios: number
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
  "promptMaxChars": 20000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5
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
  "promptMaxChars": 20000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5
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
  "promptMaxChars": 25000,
  "maxImages": 50,
  "maxVideos": 10,
  "maxAudios": 10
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
  "promptMaxChars": 25000,
  "maxImages": 50,
  "maxVideos": 10,
  "maxAudios": 10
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
  "promptMaxChars": 5000,
  "maxImages": 9,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 5000,
  "maxImages": 9,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 5000,
  "maxImages": 5,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 5000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1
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
  "promptMaxChars": 2048,
  "maxImages": 7,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 2048,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 4096,
  "maxImages": 8,
  "maxVideos": 3,
  "maxAudios": 3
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
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 4096,
  "maxImages": 7,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 4096,
  "maxImages": 7,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 25000,
  "maxImages": 50,
  "maxVideos": 1,
  "maxAudios": 10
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
  "promptMaxChars": 25000,
  "maxImages": 50,
  "maxVideos": 1,
  "maxAudios": 10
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
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1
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
  "promptMaxChars": 1200,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1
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
  "promptMaxChars": 1200,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1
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
  "promptMaxChars": 16000,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3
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
  "promptMaxChars": 2500,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 2500,
  "maxImages": 1,
  "maxVideos": 1,
  "maxAudios": 0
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
  "promptMaxChars": 2500,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 2500,
  "maxImages": 7,
  "maxVideos": 1,
  "maxAudios": 0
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
  "promptMaxChars": 11000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 0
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
  "promptMaxChars": 22000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 11000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 0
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
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 15000,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5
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
  "promptMaxChars": 7000,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3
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
  "promptMaxChars": 7000,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3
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
  "promptMaxChars": 7000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 7000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 2000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 32000,
  "maxImages": 20,
  "maxVideos": 5,
  "maxAudios": 5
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
  "promptMaxChars": 8000,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3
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
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 20000,
  "maxImages": 30,
  "maxVideos": 5,
  "maxAudios": 5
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
  "promptMaxChars": 1000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 0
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
  "promptMaxChars": 4805,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3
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
  "promptMaxChars": 14805,
  "maxImages": 30,
  "maxVideos": 10,
  "maxAudios": 10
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
  "promptMaxChars": 14805,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5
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
  "promptMaxChars": 14805,
  "maxImages": 10,
  "maxVideos": 1,
  "maxAudios": 5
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
  "promptMaxChars": 14805,
  "maxImages": 30,
  "maxVideos": 1,
  "maxAudios": 10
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
  "promptMaxChars": 14805,
  "maxImages": 30,
  "maxVideos": 10,
  "maxAudios": 10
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
  "promptMaxChars": 14805,
  "maxImages": 10,
  "maxVideos": 5,
  "maxAudios": 5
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
  "promptMaxChars": 14805,
  "maxImages": 30,
  "maxVideos": 1,
  "maxAudios": 10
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
  "promptMaxChars": 4805,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3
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
  "promptMaxChars": 4805,
  "maxImages": 9,
  "maxVideos": 3,
  "maxAudios": 3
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
  "promptMaxChars": 4096,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1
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
  "promptMaxChars": 2000,
  "maxImages": 1,
  "maxVideos": 0,
  "maxAudios": 1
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
  "promptMaxChars": 3000,
  "maxImages": 10,
  "maxVideos": 3,
  "maxAudios": 0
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
  "promptMaxChars": 5000,
  "maxImages": 12,
  "maxVideos": 0,
  "maxAudios": 3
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
