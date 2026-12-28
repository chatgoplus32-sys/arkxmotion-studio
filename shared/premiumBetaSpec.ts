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
  /** Peran media options (roles): firstFrame/lastFrame/referenceImage/
   * referenceVideo/referenceAudio/sourceImage/sourceAudio/sourceVideo/
   * motionImage/motionVideo/brollImage/brollVideo -> maks per peran. */
  roles: Record<string, number>
  refAudioNeedsVisual: boolean
  lastFrameNeedsFirst: boolean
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 5, "referenceImage": 10, "referenceVideo": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 5, "referenceImage": 10, "referenceVideo": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 10, "referenceImage": 50, "referenceVideo": 10},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 10, "referenceImage": 50, "referenceVideo": 10},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "referenceImage": 9},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "referenceImage": 9},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceImage": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"lastFrame": 1, "sourceAudio": 1, "sourceImage": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "referenceImage": 7},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "referenceAudio": 3, "referenceImage": 8, "referenceVideo": 3},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "referenceImage": 7},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "referenceImage": 7},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"referenceAudio": 10, "referenceImage": 50, "sourceVideo": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"referenceAudio": 10, "referenceImage": 50, "sourceVideo": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"sourceAudio": 1, "sourceImage": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"sourceAudio": 1, "sourceImage": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"sourceAudio": 1, "sourceImage": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "referenceAudio": 3, "referenceImage": 9, "referenceVideo": 3},
  "refAudioNeedsVisual": true,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"motionImage": 1, "motionVideo": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceImage": 7, "referenceVideo": 1, "sourceVideo": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceImage": 10, "referenceVideo": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceImage": 10, "referenceVideo": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 5, "referenceImage": 10, "referenceVideo": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 3, "referenceImage": 9, "referenceVideo": 3},
  "refAudioNeedsVisual": true,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 3, "referenceImage": 9, "referenceVideo": 3},
  "refAudioNeedsVisual": true,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"referenceAudio": 5, "referenceImage": 20, "referenceVideo": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 3, "referenceImage": 9, "referenceVideo": 3},
  "refAudioNeedsVisual": true,
  "lastFrameNeedsFirst": false,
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
  "roles": {"sourceImage": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "referenceAudio": 5, "referenceImage": 30, "referenceVideo": 5},
  "refAudioNeedsVisual": true,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 3, "referenceImage": 9, "referenceVideo": 3},
  "refAudioNeedsVisual": true,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 10, "referenceImage": 30, "referenceVideo": 10},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 5, "referenceImage": 10, "referenceVideo": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"referenceAudio": 5, "referenceImage": 10, "sourceVideo": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"referenceAudio": 10, "referenceImage": 30, "sourceVideo": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 10, "referenceImage": 30, "referenceVideo": 10},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 5, "referenceImage": 10, "referenceVideo": 5},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": true,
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
  "roles": {"referenceAudio": 10, "referenceImage": 30, "sourceVideo": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 3, "referenceImage": 9, "referenceVideo": 3},
  "refAudioNeedsVisual": true,
  "lastFrameNeedsFirst": true,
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
  "roles": {"firstFrame": 1, "lastFrame": 1, "referenceAudio": 3, "referenceImage": 9, "referenceVideo": 3},
  "refAudioNeedsVisual": true,
  "lastFrameNeedsFirst": true,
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
  "roles": {"sourceAudio": 1, "sourceImage": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"sourceAudio": 1, "sourceImage": 1},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"brollImage": 10, "brollVideo": 3},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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
  "roles": {"referenceAudio": 3, "referenceImage": 12},
  "refAudioNeedsVisual": false,
  "lastFrameNeedsFirst": false,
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

export interface PremiumBetaSlot {
  role: string
  label: string
  kind: 'image' | 'video' | 'audio'
  min: number
  max: number
  /** Field upstream kanonis persis media_fields options. */
  field: string
  /** true = field array (reference_* / broll_*), false = satu data URI. */
  array: boolean
}

const SLOT_META: Record<string, { label: string; kind: PremiumBetaSlot['kind']; field: string; array: boolean }> = {
  firstFrame: { label: 'Frame awal (start frame)', kind: 'image', field: 'first_frame', array: false },
  lastFrame: { label: 'Frame akhir (end frame)', kind: 'image', field: 'last_frame', array: false },
  sourceImage: { label: 'Gambar sumber', kind: 'image', field: 'source_image', array: false },
  sourceAudio: { label: 'Audio suara', kind: 'audio', field: 'source_audio', array: false },
  sourceVideo: { label: 'Video sumber', kind: 'video', field: 'source_video', array: false },
  motionImage: { label: 'Gambar karakter', kind: 'image', field: 'motion_image', array: false },
  motionVideo: { label: 'Video gerakan', kind: 'video', field: 'motion_video', array: false },
  referenceImage: { label: 'Gambar referensi', kind: 'image', field: 'reference_images', array: true },
  referenceVideo: { label: 'Video referensi', kind: 'video', field: 'reference_videos', array: true },
  referenceAudio: { label: 'Audio referensi', kind: 'audio', field: 'reference_audios', array: true },
  brollImage: { label: 'Gambar B-roll', kind: 'image', field: 'broll_images', array: true },
  brollVideo: { label: 'Video B-roll', kind: 'video', field: 'broll_videos', array: true },
}

/**
 * Slot unggah persis kebutuhan model+mode menurut roles options Nexabot:
 * t2v tanpa media; i2v frame awal wajib + frame akhir opsional (atau
 * gambar sumber); r2v media referensi; extend video sumber wajib +
 * referensi opsional; avatar gambar+audio sumber wajib; motion gambar
 * karakter + video gerakan wajib. Satu sumber UI + validasi + upstream.
 */
export function premiumBetaMediaSlots(m: PremiumBetaModel, mode: string): PremiumBetaSlot[] {
  const r = m.roles || {}
  const buat = (role: string, min: number): PremiumBetaSlot | null => {
    const max = r[role]
    if (!max) return null
    const meta = SLOT_META[role]
    return { role, label: meta.label, kind: meta.kind, min, max, field: meta.field, array: meta.array }
  }
  const daftar: Array<PremiumBetaSlot | null> = []
  if (mode === 'i2v') {
    daftar.push(buat('firstFrame', 1), buat('sourceImage', 1), buat('lastFrame', 0), buat('sourceAudio', 0))
  } else if (mode === 'r2v') {
    daftar.push(buat('referenceImage', 0), buat('referenceVideo', 0), buat('referenceAudio', 0), buat('brollImage', 0), buat('brollVideo', 0), buat('sourceVideo', 0))
  } else if (mode === 'extend') {
    daftar.push(buat('sourceVideo', 1), buat('referenceImage', 0), buat('referenceAudio', 0))
  } else if (mode === 'avatar') {
    daftar.push(buat('sourceImage', 1), buat('sourceAudio', 1))
  } else if (mode === 'motion') {
    daftar.push(buat('motionImage', 1), buat('motionVideo', 1))
  }
  return daftar.filter((s): s is PremiumBetaSlot => s !== null)
}

/** Cek hitungan media UI terhadap slot model+mode (sebelum potong saldo). */
export function premiumBetaCekMedia(
  m: PremiumBetaModel, mode: string,
  hitung: { images: number; videos: number; audios: number },
): string | null {
  const slots = premiumBetaMediaSlots(m, mode)
  const per = { image: hitung.images, video: hitung.videos, audio: hitung.audios }
  for (const kind of ['image', 'video', 'audio'] as const) {
    const min = slots.filter((x) => x.kind === kind).reduce((n, x) => n + x.min, 0)
    const max = slots.filter((x) => x.kind === kind).reduce((n, x) => n + x.max, 0)
    if (per[kind] < min) {
      const wajib = slots.filter((x) => x.kind === kind && x.min > 0).map((x) => x.label).join(' + ')
      return `${m.label} mode ${mode} butuh ${wajib} (wajib) — unggah dulu di panel media.`
    }
    if (per[kind] > max) {
      return max === 0
        ? `${m.label} mode ${mode} tidak menerima ${kind === 'image' ? 'gambar' : kind} — hapus unggahan itu atau pilih mode lain.`
        : `${m.label} mode ${mode} menerima maks ${max} ${kind === 'image' ? 'gambar' : kind} (${slots.filter((x) => x.kind === kind).map((x) => `${x.label} maks ${x.max}`).join(', ')}).`
    }
  }
  const total = hitung.images + hitung.videos + hitung.audios
  if (m.maxRefTotal !== null && total > m.maxRefTotal) {
    return `${m.label} menerima maks ${m.maxRefTotal} media referensi total (sekarang ${total}).`
  }
  if (mode === 'r2v' && total < 1) return `${m.label} mode r2v butuh minimal 1 media referensi — unggah dulu di panel media.`
  if (m.refAudioNeedsVisual && hitung.audios > 0 && hitung.images + hitung.videos < 1) {
    return `${m.label}: audio referensi harus disertai gambar/video referensi.`
  }
  return null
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
  first_frame?: unknown
  last_frame?: unknown
  source_image?: unknown
  source_audio?: unknown
  source_video?: unknown
  motion_image?: unknown
  motion_video?: unknown
  broll_images?: unknown
  broll_videos?: unknown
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
  // Media per PERAN (roles options): field kanonis per slot, atau array
  // generik lama (images/reference_videos/reference_audios) yang dipetakan
  // berurutan ke slot sejenis — urutan unggah UI = urutan slot.
  const ambil = (v: unknown): unknown[] => (Array.isArray(v) ? v : v ? [v] : [])
  const pool: Record<string, unknown[]> = {
    image: [...ambil(body.images)],
    video: [...ambil(body.videos)],
    audio: [...ambil(body.audios)],
  }
  // Array referensi eksplisit masuk pool hanya bila slot referensinya ada;
  // bila tidak, itu media salah mode dan harus ditolak, bukan dibuang.
  const slots = premiumBetaMediaSlots(spec, mode)
  const adaSlot = (field: string) => slots.some((x) => x.field === field)
  if (!adaSlot('reference_images')) pool.image.push(...ambil(body.reference_images))
  if (!adaSlot('reference_videos')) pool.video.push(...ambil(body.reference_videos))
  if (!adaSlot('reference_audios')) pool.audio.push(...ambil(body.reference_audios))
  const perSlot = new Map<string, unknown[]>()
  for (const slot of slots) {
    const eksplisit = (body as Record<string, unknown>)[slot.field]
    let nilai: unknown[]
    if (eksplisit !== undefined) {
      nilai = ambil(eksplisit)
    } else if (slot.array && slot.field.startsWith('reference_')) {
      nilai = ambil((body as Record<string, unknown>)[slot.field])
      if (nilai.length === 0) nilai = pool[slot.kind].splice(0, slot.max)
    } else {
      nilai = pool[slot.kind].splice(0, slot.max)
    }
    if (nilai.length < slot.min) {
      return { ok: false, error: `${spec.label} mode ${mode} butuh ${slot.label.toLowerCase()} (wajib) — unggah dulu.` }
    }
    if (nilai.length > slot.max) {
      return { ok: false, error: `${spec.label} mode ${mode} menerima maks ${slot.max} ${slot.label.toLowerCase()}.` }
    }
    perSlot.set(slot.role, nilai)
  }
  const sisa = pool.image.length + pool.video.length + pool.audio.length
  if (sisa > 0) {
    return { ok: false, error: mode === 't2v'
      ? `${spec.label} mode t2v tidak menerima media — kosongkan unggahan atau pilih mode lain.`
      : `${spec.label} mode ${mode} tidak menerima media di luar slotnya (${slots.map((x) => x.label).join(', ') || 'tanpa media'}).` }
  }
  const totalMedia = [...perSlot.values()].reduce((n, v) => n + v.length, 0)
  if (spec.maxRefTotal !== null && totalMedia > spec.maxRefTotal) {
    return { ok: false, error: `${spec.label} menerima maks ${spec.maxRefTotal} media referensi total.` }
  }
  if (mode === 'r2v' && totalMedia < 1) {
    return { ok: false, error: `${spec.label} mode r2v butuh minimal 1 media referensi.` }
  }
  if (spec.refAudioNeedsVisual) {
    const audioRef = (perSlot.get('referenceAudio') || []).length
    const visual = slots.filter((x) => x.kind !== 'audio').reduce((n, x) => n + (perSlot.get(x.role) || []).length, 0)
    if (audioRef > 0 && visual < 1) {
      return { ok: false, error: `${spec.label}: audio referensi harus disertai gambar/video referensi.` }
    }
  }
  if (spec.lastFrameNeedsFirst && (perSlot.get('lastFrame') || []).length > 0 && (perSlot.get('firstFrame') || []).length < 1) {
    return { ok: false, error: `${spec.label}: frame akhir butuh frame awal.` }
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
  // Field peran kanonis persis media_fields options. Field generik
  // images dibaca upstream sebagai referensi (kegagalan avatar live
  // 28 Des), jadi frame/sumber TIDAK dikirim sebagai images.
  for (const slot of slots) {
    const nilai = perSlot.get(slot.role) || []
    if (nilai.length === 0) continue
    upstreamBody[slot.field] = slot.array ? nilai : nilai[0]
  }
  return { ok: true, spec, mode, prompt, upstreamBody }
}
