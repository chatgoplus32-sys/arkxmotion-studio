// ============================================================
// AUTO CONTENT — data template (dibangkitkan dari implementasi
// auto-content di nexabot.id, diekstrak 2 Des 2026).
//
// Jangan sunting manual; perubahan harus lewat ekstraksi ulang.
// Pool field/slot gambar: setiap objek unik disimpan sekali,
// template menyimpan indeksnya (fields/images) — decode identik
// dengan data sumber (divalidasi round-trip saat generasi).
// ============================================================

export interface AutoContentOption {
  value: string
  label: string
}

export interface AutoContentField {
  id: string
  label: string
  type: 'text' | 'textarea' | 'select'
  placeholder?: string
  maxLength?: number
  required?: boolean
  help?: string
  default?: string
  options?: AutoContentOption[]
}

export interface AutoContentImageSlot {
  id: string
  label: string
  hint?: string
  required?: boolean
}

export interface AutoContentCategory {
  id: string
  name: string
  description: string
  icon: string
}

export interface AutoContentTemplate {
  id: string
  category: string
  name: string
  description: string
  tags: string[]
  /** Indeks ke AUTO_CONTENT_FIELDS */
  fields: number[]
  /** Indeks ke AUTO_CONTENT_IMAGES */
  images: number[]
  voice: boolean
  /** 1 = 16:9, 2 = 9:16 (parameter rasio ARKX Nxbot) */
  defaultRatio: number
  defaultDuration: number
  popular?: boolean
}

export const AUTO_CONTENT_CATEGORIES: AutoContentCategory[] = [
  {
    "id": "ugc",
    "name": "UGC Ads",
    "description": "Real-looking creators promoting your product — vlogs, reviews, unboxings, try-ons.",
    "icon": "smartphone"
  },
  {
    "id": "product",
    "name": "Product Showcase",
    "description": "Polished commercials and hero shots that make the product the star.",
    "icon": "package"
  },
  {
    "id": "fashion",
    "name": "Fashion & Beauty",
    "description": "Lookbooks, makeup, skincare and outfit content.",
    "icon": "shirt"
  },
  {
    "id": "food",
    "name": "Food & Drink",
    "description": "Mouth-watering food, drinks, cafés and restaurant promos.",
    "icon": "utensils"
  },
  {
    "id": "tutorial",
    "name": "Tutorial & How-to",
    "description": "Step-by-step demos, recipes, DIY and quick tips.",
    "icon": "graduation"
  },
  {
    "id": "talking",
    "name": "Presenter & Talking Head",
    "description": "A presenter talking to camera — explainers, news, podcasts, testimonials.",
    "icon": "mic"
  },
  {
    "id": "animation",
    "name": "Animation",
    "description": "3D, 2D, anime, clay and motion-graphic animated videos.",
    "icon": "sparkles"
  },
  {
    "id": "story",
    "name": "Skits & Storytelling",
    "description": "POV, comedy skits, short dramas and trending story formats.",
    "icon": "clapperboard"
  },
  {
    "id": "place",
    "name": "Places & Business",
    "description": "Property tours, hotels, travel, shops and local business promos.",
    "icon": "map"
  }
]

export const AUTO_CONTENT_LANGUAGES: AutoContentOption[] = [
  {
    "value": "id",
    "label": "Bahasa Indonesia"
  },
  {
    "value": "en",
    "label": "English"
  },
  {
    "value": "ms",
    "label": "Bahasa Melayu"
  },
  {
    "value": "jv",
    "label": "Javanese"
  },
  {
    "value": "su",
    "label": "Sundanese"
  },
  {
    "value": "ar",
    "label": "Arabic"
  },
  {
    "value": "zh",
    "label": "Mandarin Chinese"
  },
  {
    "value": "ja",
    "label": "Japanese"
  },
  {
    "value": "ko",
    "label": "Korean"
  },
  {
    "value": "hi",
    "label": "Hindi"
  },
  {
    "value": "th",
    "label": "Thai"
  },
  {
    "value": "vi",
    "label": "Vietnamese"
  },
  {
    "value": "tl",
    "label": "Filipino"
  },
  {
    "value": "es",
    "label": "Spanish"
  },
  {
    "value": "pt",
    "label": "Portuguese"
  },
  {
    "value": "fr",
    "label": "French"
  },
  {
    "value": "de",
    "label": "German"
  }
]

export const AUTO_CONTENT_FIELDS: AutoContentField[] = [
  {
    "id": "brand",
    "label": "Brand name",
    "type": "text",
    "placeholder": "e.g. Glowra",
    "maxLength": 40,
    "required": true
  },
  {
    "id": "product",
    "label": "Product name",
    "type": "text",
    "placeholder": "e.g. Anti-Dandruff Shampoo 250ml",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "details",
    "label": "Key benefits / what to highlight",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 180,
    "required": true
  },
  {
    "id": "gender",
    "label": "Presenter",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "age",
    "label": "Presenter age",
    "type": "select",
    "options": [
      {
        "value": "young-adult",
        "label": "20s"
      },
      {
        "value": "adult",
        "label": "30s–40s"
      },
      {
        "value": "mature",
        "label": "50+"
      },
      {
        "value": "teen",
        "label": "Late teens"
      }
    ],
    "default": "young-adult"
  },
  {
    "id": "look",
    "label": "Presenter look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "indonesian-hijab",
        "label": "Indonesian, wearing hijab"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  },
  {
    "id": "setting",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Cozy bedroom"
      },
      {
        "value": "bathroom",
        "label": "Bright bathroom"
      },
      {
        "value": "kitchen",
        "label": "Home kitchen"
      },
      {
        "value": "living-room",
        "label": "Living room"
      },
      {
        "value": "car",
        "label": "Inside a car"
      },
      {
        "value": "cafe",
        "label": "Café"
      },
      {
        "value": "office",
        "label": "Office / desk"
      },
      {
        "value": "outdoor",
        "label": "Outdoor street"
      },
      {
        "value": "park",
        "label": "Park"
      },
      {
        "value": "gym",
        "label": "Gym"
      }
    ],
    "default": "bedroom"
  },
  {
    "id": "cta",
    "label": "Call to action",
    "type": "text",
    "placeholder": "e.g. Check out now, link in bio!",
    "maxLength": 60
  },
  {
    "id": "details",
    "label": "What is inside / what to show off",
    "type": "textarea",
    "placeholder": "e.g. Pink box, gold seal, 3 mini serums and a card",
    "maxLength": 180
  },
  {
    "id": "setting",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Cozy bedroom"
      },
      {
        "value": "bathroom",
        "label": "Bright bathroom"
      },
      {
        "value": "kitchen",
        "label": "Home kitchen"
      },
      {
        "value": "living-room",
        "label": "Living room"
      },
      {
        "value": "car",
        "label": "Inside a car"
      },
      {
        "value": "cafe",
        "label": "Café"
      },
      {
        "value": "office",
        "label": "Office / desk"
      },
      {
        "value": "outdoor",
        "label": "Outdoor street"
      },
      {
        "value": "park",
        "label": "Park"
      },
      {
        "value": "gym",
        "label": "Gym"
      }
    ],
    "default": "living-room"
  },
  {
    "id": "tone",
    "label": "Tone",
    "type": "select",
    "options": [
      {
        "value": "excited",
        "label": "Excited & energetic"
      },
      {
        "value": "friendly",
        "label": "Friendly & casual"
      },
      {
        "value": "calm",
        "label": "Calm & trustworthy"
      },
      {
        "value": "funny",
        "label": "Funny & playful"
      },
      {
        "value": "luxury",
        "label": "Elegant & premium"
      },
      {
        "value": "emotional",
        "label": "Warm & emotional"
      }
    ],
    "default": "friendly"
  },
  {
    "id": "brand",
    "label": "Brand / store name",
    "type": "text",
    "placeholder": "e.g. Glowra",
    "maxLength": 40,
    "required": false
  },
  {
    "id": "product",
    "label": "Item name",
    "type": "text",
    "placeholder": "e.g. Linen oversized shirt, sage green",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "details",
    "label": "Fit & details to show",
    "type": "textarea",
    "placeholder": "e.g. Flowy fit, hidden pockets, soft fabric, comes in 4 colors",
    "maxLength": 180
  },
  {
    "id": "tone",
    "label": "Tone",
    "type": "select",
    "options": [
      {
        "value": "excited",
        "label": "Excited & energetic"
      },
      {
        "value": "friendly",
        "label": "Friendly & casual"
      },
      {
        "value": "calm",
        "label": "Calm & trustworthy"
      },
      {
        "value": "funny",
        "label": "Funny & playful"
      },
      {
        "value": "luxury",
        "label": "Elegant & premium"
      },
      {
        "value": "emotional",
        "label": "Warm & emotional"
      }
    ],
    "default": "excited"
  },
  {
    "id": "details",
    "label": "How it is used / benefits",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 180
  },
  {
    "id": "timeOfDay",
    "label": "Time & lighting",
    "type": "select",
    "options": [
      {
        "value": "day",
        "label": "Soft daylight"
      },
      {
        "value": "golden",
        "label": "Golden hour"
      },
      {
        "value": "night",
        "label": "Night / warm lamps"
      },
      {
        "value": "studio",
        "label": "Clean studio light"
      }
    ],
    "default": "day"
  },
  {
    "id": "script",
    "label": "Custom line to say (optional)",
    "type": "textarea",
    "placeholder": "Leave empty and we will write a natural line for you",
    "help": "Short is better — about 15–25 words fits a 15-second video.",
    "maxLength": 200
  },
  {
    "id": "before",
    "label": "Before (the problem)",
    "type": "text",
    "placeholder": "e.g. Dull, oily skin with big pores",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "after",
    "label": "After (the result)",
    "type": "text",
    "placeholder": "e.g. Fresh, glowing, smooth skin",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "setting",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Cozy bedroom"
      },
      {
        "value": "bathroom",
        "label": "Bright bathroom"
      },
      {
        "value": "kitchen",
        "label": "Home kitchen"
      },
      {
        "value": "living-room",
        "label": "Living room"
      },
      {
        "value": "car",
        "label": "Inside a car"
      },
      {
        "value": "cafe",
        "label": "Café"
      },
      {
        "value": "office",
        "label": "Office / desk"
      },
      {
        "value": "outdoor",
        "label": "Outdoor street"
      },
      {
        "value": "park",
        "label": "Park"
      },
      {
        "value": "gym",
        "label": "Gym"
      }
    ],
    "default": "bathroom"
  },
  {
    "id": "details",
    "label": "Their experience / result",
    "type": "textarea",
    "placeholder": "e.g. Used it for 2 weeks, my back pain is way better, sleeping well again",
    "maxLength": 180,
    "required": true
  },
  {
    "id": "details",
    "label": "When / how they use it in the day",
    "type": "textarea",
    "placeholder": "e.g. Morning coffee at the desk, refill at the gym, before bed",
    "maxLength": 180
  },
  {
    "id": "audience",
    "label": "Lifestyle",
    "type": "text",
    "placeholder": "e.g. College student, remote worker, new mom",
    "maxLength": 60
  },
  {
    "id": "timeOfDay",
    "label": "Lighting",
    "type": "select",
    "options": [
      {
        "value": "day",
        "label": "Soft daylight"
      },
      {
        "value": "golden",
        "label": "Golden hour"
      },
      {
        "value": "night",
        "label": "Night / warm lamps"
      },
      {
        "value": "studio",
        "label": "Clean studio light"
      }
    ],
    "default": "day"
  },
  {
    "id": "question",
    "label": "Interview question",
    "type": "text",
    "placeholder": "e.g. What is the one skincare product you can not live without?",
    "maxLength": 90
  },
  {
    "id": "details",
    "label": "Key benefits / what to highlight",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 180
  },
  {
    "id": "gender",
    "label": "Person interviewed",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "location",
    "label": "Street / city",
    "type": "text",
    "placeholder": "e.g. Busy street in Jakarta",
    "maxLength": 50
  },
  {
    "id": "problem",
    "label": "The problem",
    "type": "text",
    "placeholder": "e.g. Phone always dies before lunch",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "details",
    "label": "How the product solves it",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 180
  },
  {
    "id": "tone",
    "label": "Tone",
    "type": "select",
    "options": [
      {
        "value": "excited",
        "label": "Excited & energetic"
      },
      {
        "value": "friendly",
        "label": "Friendly & casual"
      },
      {
        "value": "calm",
        "label": "Calm & trustworthy"
      },
      {
        "value": "funny",
        "label": "Funny & playful"
      },
      {
        "value": "luxury",
        "label": "Elegant & premium"
      },
      {
        "value": "emotional",
        "label": "Warm & emotional"
      }
    ],
    "default": "funny"
  },
  {
    "id": "details",
    "label": "Satisfying actions / sounds",
    "type": "textarea",
    "placeholder": "e.g. Peel the seal, click the cap, pump the thick gel, tap the glass jar",
    "maxLength": 180
  },
  {
    "id": "surface",
    "label": "Surface",
    "type": "select",
    "options": [
      {
        "value": "marble",
        "label": "White marble"
      },
      {
        "value": "wood",
        "label": "Warm wood"
      },
      {
        "value": "linen",
        "label": "Soft linen"
      },
      {
        "value": "vanity",
        "label": "Bathroom vanity"
      }
    ],
    "default": "marble"
  },
  {
    "id": "details",
    "label": "Why it is the favorite",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 180
  },
  {
    "id": "details",
    "label": "What surprises them",
    "type": "textarea",
    "placeholder": "e.g. Way creamier than expected, not too sweet, smells like vanilla",
    "maxLength": 180
  },
  {
    "id": "duo",
    "label": "Who",
    "type": "select",
    "options": [
      {
        "value": "couple",
        "label": "Couple"
      },
      {
        "value": "girls",
        "label": "Two female friends"
      },
      {
        "value": "guys",
        "label": "Two male friends"
      },
      {
        "value": "mixed",
        "label": "Friends (man & woman)"
      },
      {
        "value": "family",
        "label": "Mother & daughter"
      }
    ],
    "default": "couple"
  },
  {
    "id": "details",
    "label": "Details to show off (optional)",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 180
  },
  {
    "id": "backdrop",
    "label": "Background color / surface",
    "type": "text",
    "placeholder": "e.g. soft peach seamless backdrop",
    "maxLength": 60
  },
  {
    "id": "style",
    "label": "Visual style",
    "type": "select",
    "options": [
      {
        "value": "cinematic",
        "label": "Cinematic"
      },
      {
        "value": "bright",
        "label": "Bright & clean"
      },
      {
        "value": "moody",
        "label": "Moody & dramatic"
      },
      {
        "value": "minimal",
        "label": "Minimal"
      }
    ],
    "default": "bright"
  },
  {
    "id": "surface",
    "label": "Reveal surface",
    "type": "select",
    "options": [
      {
        "value": "marble",
        "label": "Black marble"
      },
      {
        "value": "silk",
        "label": "Flowing silk"
      },
      {
        "value": "velvet",
        "label": "Dark velvet"
      },
      {
        "value": "stone",
        "label": "Wet stone & water"
      },
      {
        "value": "gold",
        "label": "Warm gold reflections"
      }
    ],
    "default": "marble"
  },
  {
    "id": "details",
    "label": "Features to highlight",
    "type": "textarea",
    "placeholder": "e.g. Aluminium body, 40h battery, RGB glow",
    "maxLength": 180
  },
  {
    "id": "style",
    "label": "Visual style",
    "type": "select",
    "options": [
      {
        "value": "cinematic",
        "label": "Cinematic"
      },
      {
        "value": "bright",
        "label": "Bright & clean"
      },
      {
        "value": "moody",
        "label": "Moody & dramatic"
      },
      {
        "value": "minimal",
        "label": "Minimal"
      }
    ],
    "default": "moody"
  },
  {
    "id": "liquid",
    "label": "Liquid / splash type",
    "type": "text",
    "placeholder": "e.g. fresh orange juice, clear serum, milk",
    "maxLength": 60
  },
  {
    "id": "details",
    "label": "What is inside / details (optional)",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 180
  },
  {
    "id": "style",
    "label": "Visual style",
    "type": "select",
    "options": [
      {
        "value": "cinematic",
        "label": "Cinematic"
      },
      {
        "value": "bright",
        "label": "Bright & clean"
      },
      {
        "value": "moody",
        "label": "Moody & dramatic"
      },
      {
        "value": "minimal",
        "label": "Minimal"
      }
    ],
    "default": "cinematic"
  },
  {
    "id": "elements",
    "label": "Floating elements",
    "type": "text",
    "placeholder": "e.g. coffee beans, cinnamon sticks, caramel drops",
    "maxLength": 80
  },
  {
    "id": "scene",
    "label": "Nature scene",
    "type": "select",
    "options": [
      {
        "value": "forest",
        "label": "Mossy forest"
      },
      {
        "value": "beach",
        "label": "Tropical beach"
      },
      {
        "value": "stream",
        "label": "Mountain stream"
      },
      {
        "value": "flowers",
        "label": "Flower field"
      },
      {
        "value": "desert",
        "label": "Desert dunes"
      },
      {
        "value": "snow",
        "label": "Snowy peak"
      }
    ],
    "default": "forest"
  },
  {
    "id": "timeOfDay",
    "label": "Lighting",
    "type": "select",
    "options": [
      {
        "value": "day",
        "label": "Soft daylight"
      },
      {
        "value": "golden",
        "label": "Golden hour"
      },
      {
        "value": "night",
        "label": "Night / warm lamps"
      },
      {
        "value": "studio",
        "label": "Clean studio light"
      }
    ],
    "default": "golden"
  },
  {
    "id": "details",
    "label": "Mood / details (optional)",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 180
  },
  {
    "id": "problem",
    "label": "Before (the problem)",
    "type": "text",
    "placeholder": "e.g. dull, stained white sneakers",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "result",
    "label": "After (the result)",
    "type": "text",
    "placeholder": "e.g. bright, spotless sneakers like new",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "props",
    "label": "Props around the product",
    "type": "text",
    "placeholder": "e.g. lemon slices, mint leaves, ice cubes",
    "maxLength": 80
  },
  {
    "id": "audience",
    "label": "Target audience",
    "type": "text",
    "placeholder": "e.g. Busy moms, college students",
    "maxLength": 60
  },
  {
    "id": "tone",
    "label": "Tone",
    "type": "select",
    "options": [
      {
        "value": "excited",
        "label": "Excited & energetic"
      },
      {
        "value": "friendly",
        "label": "Friendly & casual"
      },
      {
        "value": "calm",
        "label": "Calm & trustworthy"
      },
      {
        "value": "funny",
        "label": "Funny & playful"
      },
      {
        "value": "luxury",
        "label": "Elegant & premium"
      },
      {
        "value": "emotional",
        "label": "Warm & emotional"
      }
    ],
    "default": "luxury"
  },
  {
    "id": "dish",
    "label": "Dish / drink name",
    "type": "text",
    "placeholder": "e.g. Nasi Goreng Kampung",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "place",
    "label": "Restaurant / café / brand name",
    "type": "text",
    "placeholder": "e.g. Kopi Senja Café",
    "maxLength": 50,
    "required": false
  },
  {
    "id": "details",
    "label": "Moments to show",
    "type": "textarea",
    "placeholder": "e.g. cheese pull, crispy bite, sauce drizzle",
    "maxLength": 180
  },
  {
    "id": "steps",
    "label": "Recipe steps",
    "type": "textarea",
    "placeholder": "e.g. 1. Fry garlic 2. Add rice 3. Sauce 4. Fried egg on top",
    "maxLength": 200
  },
  {
    "id": "brand",
    "label": "Featured brand (optional)",
    "type": "text",
    "placeholder": "e.g. Glowra",
    "maxLength": 40,
    "required": false
  },
  {
    "id": "place",
    "label": "Stall / shop name",
    "type": "text",
    "placeholder": "e.g. Kopi Senja Café",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "location",
    "label": "City / location",
    "type": "text",
    "placeholder": "e.g. Bali, Indonesia",
    "maxLength": 50
  },
  {
    "id": "place",
    "label": "Café name",
    "type": "text",
    "placeholder": "e.g. Kopi Senja Café",
    "maxLength": 50,
    "required": false
  },
  {
    "id": "dish",
    "label": "Drink name",
    "type": "text",
    "placeholder": "e.g. Iced Palm Sugar Latte",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "place",
    "label": "Restaurant / café name",
    "type": "text",
    "placeholder": "e.g. Kopi Senja Café",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "dish",
    "label": "Signature dish",
    "type": "text",
    "placeholder": "e.g. Nasi Goreng Kampung",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "details",
    "label": "Flavor / texture to mention",
    "type": "textarea",
    "placeholder": "e.g. super crispy, spicy, sweet soy glaze",
    "maxLength": 180
  },
  {
    "id": "dish",
    "label": "Drink name",
    "type": "text",
    "placeholder": "e.g. Mango Fizzy Tea",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "brand",
    "label": "Brand name",
    "type": "text",
    "placeholder": "e.g. Glowra",
    "maxLength": 40,
    "required": false
  },
  {
    "id": "garnish",
    "label": "Ice / fruit / garnish",
    "type": "text",
    "placeholder": "e.g. ice cubes, mango cubes, mint",
    "maxLength": 80
  },
  {
    "id": "details",
    "label": "Moments to show",
    "type": "textarea",
    "placeholder": "e.g. chocolate drizzle, powdered sugar, fork cutting a molten center",
    "maxLength": 180
  },
  {
    "id": "place",
    "label": "Restaurant / brand name",
    "type": "text",
    "placeholder": "e.g. Kopi Senja Café",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "dish",
    "label": "New menu item",
    "type": "text",
    "placeholder": "e.g. Nasi Goreng Kampung",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "promo",
    "label": "Price / promo (optional)",
    "type": "text",
    "placeholder": "e.g. Only Rp25.000, buy 1 get 1 this week",
    "maxLength": 60
  },
  {
    "id": "steps",
    "label": "How to use it (steps)",
    "type": "textarea",
    "placeholder": "e.g. 1. Shake well 2. Spray on damp hair 3. Comb through",
    "maxLength": 150
  },
  {
    "id": "script",
    "label": "Custom line to say (optional)",
    "type": "textarea",
    "placeholder": "Leave empty and we will write a natural line for you",
    "help": "Short is better — about 15–25 words fits a 15-second video.",
    "maxLength": 160
  },
  {
    "id": "topic",
    "label": "Dish name",
    "type": "text",
    "placeholder": "e.g. Creamy garlic butter shrimp",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "steps",
    "label": "Ingredients & steps",
    "type": "textarea",
    "placeholder": "e.g. Melt butter, sauté garlic, add shrimp, pour cream, simmer 3 minutes",
    "maxLength": 150
  },
  {
    "id": "topic",
    "label": "Look / routine",
    "type": "text",
    "placeholder": "e.g. 5-minute natural glowing makeup",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "product",
    "label": "Product used (optional)",
    "type": "text",
    "placeholder": "e.g. Anti-Dandruff Shampoo 250ml",
    "maxLength": 60,
    "required": false
  },
  {
    "id": "steps",
    "label": "Steps / key points",
    "type": "textarea",
    "placeholder": "e.g. 1. Moisturizer 2. Skin tint 3. Cream blush 4. Tinted lip balm",
    "maxLength": 150
  },
  {
    "id": "topic",
    "label": "Project",
    "type": "text",
    "placeholder": "e.g. Macramé plant hanger from cotton rope",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "steps",
    "label": "Steps / key points",
    "type": "textarea",
    "placeholder": "e.g. 1. Cut 8 ropes 2. Tie a gathering knot 3. Make square knots 4. Hang the pot",
    "maxLength": 150
  },
  {
    "id": "topic",
    "label": "Exercise",
    "type": "text",
    "placeholder": "e.g. Bodyweight squat for beginners",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "steps",
    "label": "Form cues",
    "type": "textarea",
    "placeholder": "e.g. Feet shoulder-width, chest up, knees over toes, push through heels",
    "maxLength": 150
  },
  {
    "id": "setting",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Cozy bedroom"
      },
      {
        "value": "bathroom",
        "label": "Bright bathroom"
      },
      {
        "value": "kitchen",
        "label": "Home kitchen"
      },
      {
        "value": "living-room",
        "label": "Living room"
      },
      {
        "value": "car",
        "label": "Inside a car"
      },
      {
        "value": "cafe",
        "label": "Café"
      },
      {
        "value": "office",
        "label": "Office / desk"
      },
      {
        "value": "outdoor",
        "label": "Outdoor street"
      },
      {
        "value": "park",
        "label": "Park"
      },
      {
        "value": "gym",
        "label": "Gym"
      }
    ],
    "default": "gym"
  },
  {
    "id": "brand",
    "label": "App name (optional)",
    "type": "text",
    "placeholder": "e.g. Saku Wallet",
    "maxLength": 40,
    "required": false
  },
  {
    "id": "topic",
    "label": "What to teach",
    "type": "text",
    "placeholder": "e.g. How to split a bill with friends",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "steps",
    "label": "Steps / key points",
    "type": "textarea",
    "placeholder": "e.g. 1. Open the app 2. Tap Split 3. Pick friends 4. Send request",
    "maxLength": 150
  },
  {
    "id": "setting",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Cozy bedroom"
      },
      {
        "value": "bathroom",
        "label": "Bright bathroom"
      },
      {
        "value": "kitchen",
        "label": "Home kitchen"
      },
      {
        "value": "living-room",
        "label": "Living room"
      },
      {
        "value": "car",
        "label": "Inside a car"
      },
      {
        "value": "cafe",
        "label": "Café"
      },
      {
        "value": "office",
        "label": "Office / desk"
      },
      {
        "value": "outdoor",
        "label": "Outdoor street"
      },
      {
        "value": "park",
        "label": "Park"
      },
      {
        "value": "gym",
        "label": "Gym"
      }
    ],
    "default": "office"
  },
  {
    "id": "topic",
    "label": "The hack",
    "type": "text",
    "placeholder": "e.g. Peel garlic in 10 seconds with two bowls",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "steps",
    "label": "How it works",
    "type": "textarea",
    "placeholder": "e.g. Put cloves in a bowl, cover with another bowl, shake hard",
    "maxLength": 150
  },
  {
    "id": "setting",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Cozy bedroom"
      },
      {
        "value": "bathroom",
        "label": "Bright bathroom"
      },
      {
        "value": "kitchen",
        "label": "Home kitchen"
      },
      {
        "value": "living-room",
        "label": "Living room"
      },
      {
        "value": "car",
        "label": "Inside a car"
      },
      {
        "value": "cafe",
        "label": "Café"
      },
      {
        "value": "office",
        "label": "Office / desk"
      },
      {
        "value": "outdoor",
        "label": "Outdoor street"
      },
      {
        "value": "park",
        "label": "Park"
      },
      {
        "value": "gym",
        "label": "Gym"
      }
    ],
    "default": "kitchen"
  },
  {
    "id": "topic",
    "label": "Lesson topic",
    "type": "text",
    "placeholder": "e.g. How compound interest grows your savings",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "steps",
    "label": "Key points",
    "type": "textarea",
    "placeholder": "e.g. Interest earns interest, time matters most, start early",
    "maxLength": 150
  },
  {
    "id": "steps",
    "label": "Setup steps",
    "type": "textarea",
    "placeholder": "e.g. 1. Charge 30 min 2. Hold power button 3. Pair with phone",
    "maxLength": 150
  },
  {
    "id": "topic",
    "label": "Topic",
    "type": "text",
    "placeholder": "e.g. Why you should start an emergency fund",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "steps",
    "label": "Key points",
    "type": "textarea",
    "placeholder": "e.g. Covers 3–6 months of expenses, keep it separate, automate savings",
    "maxLength": 150
  },
  {
    "id": "topic",
    "label": "Headline",
    "type": "text",
    "placeholder": "e.g. Local café chain opens its 10th branch",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "details",
    "label": "News details",
    "type": "textarea",
    "placeholder": "e.g. Opening this Saturday in Bandung, first 100 guests get free coffee",
    "maxLength": 180
  },
  {
    "id": "brand",
    "label": "Channel / brand name (optional)",
    "type": "text",
    "placeholder": "e.g. Nusantara Daily",
    "maxLength": 40,
    "required": false
  },
  {
    "id": "age",
    "label": "Presenter age",
    "type": "select",
    "options": [
      {
        "value": "young-adult",
        "label": "20s"
      },
      {
        "value": "adult",
        "label": "30s–40s"
      },
      {
        "value": "mature",
        "label": "50+"
      },
      {
        "value": "teen",
        "label": "Late teens"
      }
    ],
    "default": "adult"
  },
  {
    "id": "topic",
    "label": "Topic",
    "type": "text",
    "placeholder": "e.g. The one habit that changed my productivity",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "brand",
    "label": "Show name (optional)",
    "type": "text",
    "placeholder": "e.g. Ngobrol Santai",
    "maxLength": 40,
    "required": false
  },
  {
    "id": "tone",
    "label": "Tone",
    "type": "select",
    "options": [
      {
        "value": "excited",
        "label": "Excited & energetic"
      },
      {
        "value": "friendly",
        "label": "Friendly & casual"
      },
      {
        "value": "calm",
        "label": "Calm & trustworthy"
      },
      {
        "value": "funny",
        "label": "Funny & playful"
      },
      {
        "value": "luxury",
        "label": "Elegant & premium"
      },
      {
        "value": "emotional",
        "label": "Warm & emotional"
      }
    ],
    "default": "calm"
  },
  {
    "id": "details",
    "label": "Brand story",
    "type": "textarea",
    "placeholder": "e.g. Started baking in my mom’s kitchen in 2019, now we ship across Indonesia",
    "maxLength": 180
  },
  {
    "id": "product",
    "label": "Product / service",
    "type": "text",
    "placeholder": "e.g. Anti-Dandruff Shampoo 250ml",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "details",
    "label": "Their experience",
    "type": "textarea",
    "placeholder": "e.g. Delivery was fast, skin feels softer after a week, great value",
    "maxLength": 180
  },
  {
    "id": "topic",
    "label": "Message theme",
    "type": "text",
    "placeholder": "e.g. Discipline beats motivation",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "topic",
    "label": "Lesson topic",
    "type": "text",
    "placeholder": "e.g. Why the sky is blue",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "steps",
    "label": "Key points",
    "type": "textarea",
    "placeholder": "e.g. Sunlight has all colors, blue scatters more, we see scattered light",
    "maxLength": 150
  },
  {
    "id": "topic",
    "label": "Customer question",
    "type": "text",
    "placeholder": "e.g. How long does shipping take?",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "details",
    "label": "The answer",
    "type": "textarea",
    "placeholder": "e.g. 1–3 days in Java, 3–5 days outside Java, tracking sent by WhatsApp",
    "maxLength": 180
  },
  {
    "id": "topic",
    "label": "Reflection theme",
    "type": "text",
    "placeholder": "e.g. Gratitude in small things",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "topic",
    "label": "Announcement",
    "type": "text",
    "placeholder": "e.g. Grand opening sale — 50% off everything",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "details",
    "label": "Details",
    "type": "textarea",
    "placeholder": "e.g. This weekend only, all branches, free gift for first 50 buyers",
    "maxLength": 180
  },
  {
    "id": "role",
    "label": "Expert type",
    "type": "select",
    "options": [
      {
        "value": "doctor",
        "label": "Doctor"
      },
      {
        "value": "dentist",
        "label": "Dentist"
      },
      {
        "value": "nutritionist",
        "label": "Nutritionist"
      },
      {
        "value": "pharmacist",
        "label": "Pharmacist"
      },
      {
        "value": "lawyer",
        "label": "Lawyer"
      },
      {
        "value": "finance",
        "label": "Financial advisor"
      }
    ],
    "default": "doctor"
  },
  {
    "id": "topic",
    "label": "Topic",
    "type": "text",
    "placeholder": "e.g. 3 simple habits for better sleep",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "details",
    "label": "Tips to share",
    "type": "textarea",
    "placeholder": "e.g. Same bedtime daily, no screens 1 hour before, keep the room cool",
    "maxLength": 180
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A shy little robot finds a lost kitten in the rain and gives it his umbrella",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "character",
    "label": "Main character",
    "type": "text",
    "placeholder": "e.g. a small round robot with a dented blue shell and big glowing eyes",
    "maxLength": 60
  },
  {
    "id": "world",
    "label": "World / location",
    "type": "text",
    "placeholder": "e.g. a floating island village at sunset",
    "maxLength": 60
  },
  {
    "id": "script",
    "label": "Custom line to say (optional)",
    "type": "textarea",
    "placeholder": "Leave empty and we will write a natural line for you",
    "help": "Short is better — about 15–20 words fits a 10–15 second video.",
    "maxLength": 140
  },
  {
    "id": "product",
    "label": "Product name",
    "type": "text",
    "placeholder": "e.g. Anti-Dandruff Shampoo 250ml",
    "maxLength": 60,
    "required": false
  },
  {
    "id": "character",
    "label": "Mascot",
    "type": "text",
    "placeholder": "e.g. a chubby yellow bee wearing a tiny chef hat",
    "maxLength": 60
  },
  {
    "id": "details",
    "label": "Key benefits / what to highlight",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 120
  },
  {
    "id": "cta",
    "label": "Call to action",
    "type": "text",
    "placeholder": "e.g. Check out now, link in bio!",
    "maxLength": 50
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A greedy squirrel hides all the acorns, then learns sharing keeps everyone warm in winter",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "character",
    "label": "Main character",
    "type": "text",
    "placeholder": "e.g. a little red squirrel named Kiko",
    "maxLength": 60
  },
  {
    "id": "moral",
    "label": "Lesson / moral",
    "type": "text",
    "placeholder": "e.g. Sharing makes everyone happier",
    "maxLength": 60
  },
  {
    "id": "details",
    "label": "How it works / key benefits",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 120
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A girl with a glowing sword runs across rooftops as the sky cracks open",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "character",
    "label": "Main character",
    "type": "text",
    "placeholder": "e.g. a teen swordswoman with silver hair and a red scarf",
    "maxLength": 60
  },
  {
    "id": "mood",
    "label": "Mood",
    "type": "select",
    "options": [
      {
        "value": "epic",
        "label": "Epic action"
      },
      {
        "value": "emotional",
        "label": "Emotional & nostalgic"
      },
      {
        "value": "slice",
        "label": "Bright slice-of-life"
      },
      {
        "value": "dark",
        "label": "Dark fantasy"
      }
    ],
    "default": "epic"
  },
  {
    "id": "story",
    "label": "Scene idea (optional)",
    "type": "textarea",
    "placeholder": "e.g. Tiny clay chefs build a mountain of cookies around the jar",
    "maxLength": 160,
    "required": false
  },
  {
    "id": "topic",
    "label": "Topic",
    "type": "text",
    "placeholder": "e.g. Why you should drink water before coffee",
    "maxLength": 70,
    "required": true
  },
  {
    "id": "steps",
    "label": "Steps / key points",
    "type": "textarea",
    "placeholder": "e.g. 1. Grind beans 2. Rinse filter 3. Pour slowly in circles",
    "maxLength": 120
  },
  {
    "id": "character",
    "label": "Main character",
    "type": "text",
    "placeholder": "e.g. a curious office worker with round glasses",
    "maxLength": 50
  },
  {
    "id": "palette",
    "label": "Color palette",
    "type": "select",
    "options": [
      {
        "value": "navy",
        "label": "Deep navy & cyan"
      },
      {
        "value": "cosmic",
        "label": "Cosmic purple"
      },
      {
        "value": "daylight",
        "label": "Daylight mint"
      },
      {
        "value": "ocean",
        "label": "Ocean teal"
      }
    ],
    "default": "navy"
  },
  {
    "id": "topic",
    "label": "Question or topic",
    "type": "text",
    "placeholder": "e.g. Why you can't dig through the Earth",
    "maxLength": 70,
    "required": true
  },
  {
    "id": "facts",
    "label": "Key facts to show",
    "type": "textarea",
    "placeholder": "e.g. The deepest hole is 12 km; rock flows like plastic; the core is as hot as the Sun’s surface",
    "help": "Keep them accurate — the video shows them as diagrams, not text.",
    "maxLength": 140
  },
  {
    "id": "script",
    "label": "Custom line to say (optional)",
    "type": "textarea",
    "placeholder": "Leave empty and we will write a natural line for you",
    "help": "Short is better — about 15–20 words fits a 10–15 second video.",
    "maxLength": 120
  },
  {
    "id": "details",
    "label": "How it works / key benefits",
    "type": "textarea",
    "placeholder": "e.g. Removes dandruff in 3 washes, cool menthol feel, smells fresh all day",
    "maxLength": 90
  },
  {
    "id": "audience",
    "label": "Target audience",
    "type": "text",
    "placeholder": "e.g. Busy moms, college students",
    "maxLength": 50
  },
  {
    "id": "cta",
    "label": "Call to action",
    "type": "text",
    "placeholder": "e.g. Check out now, link in bio!",
    "maxLength": 40
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A paper boat sails from a rainy village to the sea and finds a lighthouse friend",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "character",
    "label": "Main character",
    "type": "text",
    "placeholder": "e.g. a little paper boat with a sail made of a love letter",
    "maxLength": 60
  },
  {
    "id": "tone",
    "label": "Tone",
    "type": "select",
    "options": [
      {
        "value": "excited",
        "label": "Excited & energetic"
      },
      {
        "value": "friendly",
        "label": "Friendly & casual"
      },
      {
        "value": "calm",
        "label": "Calm & trustworthy"
      },
      {
        "value": "funny",
        "label": "Funny & playful"
      },
      {
        "value": "luxury",
        "label": "Elegant & premium"
      },
      {
        "value": "emotional",
        "label": "Warm & emotional"
      }
    ],
    "default": "emotional"
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A tiny knight jumps across floating platforms to grab a golden coffee cup",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "character",
    "label": "Main character",
    "type": "text",
    "placeholder": "e.g. a tiny knight with an oversized helmet",
    "maxLength": 60
  },
  {
    "id": "world",
    "label": "World / location",
    "type": "text",
    "placeholder": "e.g. a neon cyber city at night",
    "maxLength": 60
  },
  {
    "id": "story",
    "label": "POV situation",
    "type": "textarea",
    "placeholder": "e.g. POV: your mom finds out you ate the cake she saved for guests",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "gender",
    "label": "Main actor",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A customer keeps ordering coffee with more and more absurd requests",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "character",
    "label": "Second character",
    "type": "text",
    "placeholder": "e.g. a tired barista who stays way too polite",
    "maxLength": 60
  },
  {
    "id": "setting",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Cozy bedroom"
      },
      {
        "value": "bathroom",
        "label": "Bright bathroom"
      },
      {
        "value": "kitchen",
        "label": "Home kitchen"
      },
      {
        "value": "living-room",
        "label": "Living room"
      },
      {
        "value": "car",
        "label": "Inside a car"
      },
      {
        "value": "cafe",
        "label": "Café"
      },
      {
        "value": "office",
        "label": "Office / desk"
      },
      {
        "value": "outdoor",
        "label": "Outdoor street"
      },
      {
        "value": "park",
        "label": "Park"
      },
      {
        "value": "gym",
        "label": "Gym"
      }
    ],
    "default": "cafe"
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A bride walks down the aisle and sees her missing sister among the guests",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "character",
    "label": "Other character",
    "type": "text",
    "placeholder": "e.g. her cold, wealthy mother-in-law",
    "maxLength": 60
  },
  {
    "id": "location",
    "label": "Location",
    "type": "text",
    "placeholder": "e.g. a luxury wedding hall",
    "maxLength": 50
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A man nervously practices a marriage proposal in front of the mirror",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "twist",
    "label": "The twist",
    "type": "text",
    "placeholder": "e.g. the ring is for his dog",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "topic",
    "label": "What is it about?",
    "type": "text",
    "placeholder": "e.g. Working from home",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "expectation",
    "label": "Expectation",
    "type": "text",
    "placeholder": "e.g. productive at a sunny desk with coffee",
    "maxLength": 80
  },
  {
    "id": "reality",
    "label": "Reality",
    "type": "text",
    "placeholder": "e.g. in pajamas on the bed, laptop on the floor",
    "maxLength": 80
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. The boss says \"quick question\" at 4:59 pm on a Friday",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "place",
    "label": "Where",
    "type": "select",
    "options": [
      {
        "value": "office",
        "label": "Office"
      },
      {
        "value": "classroom",
        "label": "Classroom"
      },
      {
        "value": "campus",
        "label": "Campus / college"
      },
      {
        "value": "online",
        "label": "Online meeting at home"
      }
    ],
    "default": "office"
  },
  {
    "id": "age",
    "label": "Actor age",
    "type": "select",
    "options": [
      {
        "value": "young-adult",
        "label": "20s"
      },
      {
        "value": "adult",
        "label": "30s–40s"
      },
      {
        "value": "mature",
        "label": "50+"
      },
      {
        "value": "teen",
        "label": "Late teens"
      }
    ],
    "default": "young-adult"
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A night guard hears a child humming from an empty hospital ward",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "location",
    "label": "Location",
    "type": "text",
    "placeholder": "e.g. an abandoned hospital corridor",
    "maxLength": 50
  },
  {
    "id": "story",
    "label": "Story / scene idea",
    "type": "textarea",
    "placeholder": "e.g. A delivery driver finds a thank-you note and snacks left by a kid at the door",
    "maxLength": 160,
    "required": true
  },
  {
    "id": "character",
    "label": "Other character (optional)",
    "type": "text",
    "placeholder": "e.g. a 7-year-old boy waving from the window",
    "maxLength": 60
  },
  {
    "id": "setting",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Cozy bedroom"
      },
      {
        "value": "bathroom",
        "label": "Bright bathroom"
      },
      {
        "value": "kitchen",
        "label": "Home kitchen"
      },
      {
        "value": "living-room",
        "label": "Living room"
      },
      {
        "value": "car",
        "label": "Inside a car"
      },
      {
        "value": "cafe",
        "label": "Café"
      },
      {
        "value": "office",
        "label": "Office / desk"
      },
      {
        "value": "outdoor",
        "label": "Outdoor street"
      },
      {
        "value": "park",
        "label": "Park"
      },
      {
        "value": "gym",
        "label": "Gym"
      }
    ],
    "default": "outdoor"
  },
  {
    "id": "before",
    "label": "Before",
    "type": "text",
    "placeholder": "e.g. messy hair, oversized hoodie, sleepy face",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "after",
    "label": "After",
    "type": "text",
    "placeholder": "e.g. elegant evening dress, glam makeup, confident smile",
    "maxLength": 80,
    "required": true
  },
  {
    "id": "brand",
    "label": "Brand / label (optional)",
    "type": "text",
    "placeholder": "e.g. Glowra",
    "maxLength": 40,
    "required": false
  },
  {
    "id": "details",
    "label": "Fabric / collection notes",
    "type": "textarea",
    "placeholder": "e.g. Flowy satin, emerald green, Raya 2026 collection",
    "maxLength": 120
  },
  {
    "id": "venue",
    "label": "Show venue",
    "type": "select",
    "options": [
      {
        "value": "hall",
        "label": "Classic fashion-week hall"
      },
      {
        "value": "white",
        "label": "Minimal white studio"
      },
      {
        "value": "garden",
        "label": "Outdoor garden"
      },
      {
        "value": "rooftop",
        "label": "City rooftop at night"
      }
    ],
    "default": "hall"
  },
  {
    "id": "gender",
    "label": "Model",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "look",
    "label": "Model look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "indonesian-hijab",
        "label": "Indonesian, wearing hijab"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  },
  {
    "id": "location",
    "label": "Street / city",
    "type": "text",
    "placeholder": "e.g. Old Town Jakarta, Seoul Seongsu-dong",
    "maxLength": 50
  },
  {
    "id": "age",
    "label": "Model age",
    "type": "select",
    "options": [
      {
        "value": "young-adult",
        "label": "20s"
      },
      {
        "value": "adult",
        "label": "30s–40s"
      },
      {
        "value": "mature",
        "label": "50+"
      },
      {
        "value": "teen",
        "label": "Late teens"
      }
    ],
    "default": "young-adult"
  },
  {
    "id": "before",
    "label": "Starting outfit",
    "type": "select",
    "options": [
      {
        "value": "pajamas",
        "label": "Pajamas"
      },
      {
        "value": "hoodie",
        "label": "Oversized hoodie"
      },
      {
        "value": "tee",
        "label": "Plain T-shirt & shorts"
      },
      {
        "value": "gym",
        "label": "Gym wear"
      }
    ],
    "default": "pajamas"
  },
  {
    "id": "move",
    "label": "Transition move",
    "type": "select",
    "options": [
      {
        "value": "spin",
        "label": "Spin around"
      },
      {
        "value": "jump",
        "label": "Jump"
      },
      {
        "value": "snap",
        "label": "Finger snap"
      },
      {
        "value": "cover",
        "label": "Hand covers the lens"
      }
    ],
    "default": "spin"
  },
  {
    "id": "room",
    "label": "Setting",
    "type": "select",
    "options": [
      {
        "value": "bedroom",
        "label": "Bedroom mirror"
      },
      {
        "value": "street",
        "label": "City street"
      },
      {
        "value": "studio",
        "label": "Plain studio wall"
      }
    ],
    "default": "bedroom"
  },
  {
    "id": "product",
    "label": "Outfit / collection name",
    "type": "text",
    "placeholder": "e.g. Aira Abaya Series",
    "maxLength": 60,
    "required": false
  },
  {
    "id": "details",
    "label": "What to highlight",
    "type": "textarea",
    "placeholder": "e.g. Breathable voal, wudhu-friendly sleeves, 6 colors",
    "maxLength": 120
  },
  {
    "id": "product",
    "label": "Product name",
    "type": "text",
    "placeholder": "e.g. Hydra Glow Serum 30ml",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "details",
    "label": "Texture / feel",
    "type": "textarea",
    "placeholder": "e.g. Lightweight gel, absorbs fast, dewy finish",
    "maxLength": 120
  },
  {
    "id": "product",
    "label": "Product name",
    "type": "text",
    "placeholder": "e.g. Velvet Matte Lip Cream",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "shade",
    "label": "Shade / finish",
    "type": "text",
    "placeholder": "e.g. 05 Rosewood, satin matte",
    "maxLength": 50
  },
  {
    "id": "swatch",
    "label": "Swatch type",
    "type": "select",
    "options": [
      {
        "value": "lips",
        "label": "Applied on lips"
      },
      {
        "value": "arm",
        "label": "Swatch on the arm"
      },
      {
        "value": "both",
        "label": "Arm swatch then lips"
      }
    ],
    "default": "lips"
  },
  {
    "id": "look",
    "label": "Skin tone / look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "indonesian-hijab",
        "label": "Indonesian, wearing hijab"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  },
  {
    "id": "product",
    "label": "Perfume name",
    "type": "text",
    "placeholder": "e.g. Noir Jasmine EDP 50ml",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "notes",
    "label": "Scent notes",
    "type": "text",
    "placeholder": "e.g. Jasmine, vanilla, sandalwood",
    "maxLength": 80
  },
  {
    "id": "mood",
    "label": "Mood",
    "type": "select",
    "options": [
      {
        "value": "floral",
        "label": "Blooming flower garden"
      },
      {
        "value": "ocean",
        "label": "Fresh ocean breeze"
      },
      {
        "value": "night",
        "label": "Dark, sensual night"
      },
      {
        "value": "citrus",
        "label": "Sunny citrus summer"
      },
      {
        "value": "oud",
        "label": "Warm oud & desert"
      }
    ],
    "default": "floral"
  },
  {
    "id": "product",
    "label": "Item name",
    "type": "text",
    "placeholder": "e.g. Aurora 18K Gold Ring",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "details",
    "label": "Material / details",
    "type": "textarea",
    "placeholder": "e.g. 18K rose gold, lab diamond, sapphire crystal",
    "maxLength": 100
  },
  {
    "id": "surface",
    "label": "Presentation",
    "type": "select",
    "options": [
      {
        "value": "velvet",
        "label": "Black velvet"
      },
      {
        "value": "marble",
        "label": "White marble"
      },
      {
        "value": "silk",
        "label": "Flowing silk"
      },
      {
        "value": "worn",
        "label": "Worn by a model"
      }
    ],
    "default": "velvet"
  },
  {
    "id": "product",
    "label": "Product name",
    "type": "text",
    "placeholder": "e.g. Silk Repair Hair Serum",
    "maxLength": 60,
    "required": true
  },
  {
    "id": "details",
    "label": "Key benefits / what to highlight",
    "type": "textarea",
    "placeholder": "e.g. Frizz-free 72 hours, argan oil, mirror shine",
    "maxLength": 120
  },
  {
    "id": "hair",
    "label": "Hair type",
    "type": "select",
    "options": [
      {
        "value": "straight",
        "label": "Long & straight"
      },
      {
        "value": "wavy",
        "label": "Soft waves"
      },
      {
        "value": "curly",
        "label": "Bouncy curls"
      },
      {
        "value": "bob",
        "label": "Short bob"
      }
    ],
    "default": "straight"
  },
  {
    "id": "look",
    "label": "Presenter look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  },
  {
    "id": "script",
    "label": "Voiceover line (optional)",
    "type": "textarea",
    "placeholder": "Leave empty and we will write a natural line for you",
    "help": "Short is better — about 15–25 words fits a 15-second video.",
    "maxLength": 140
  },
  {
    "id": "concept",
    "label": "Shoot concept",
    "type": "text",
    "placeholder": "e.g. Y2K denim editorial, Lebaran family catalog",
    "maxLength": 80
  },
  {
    "id": "set",
    "label": "Location",
    "type": "select",
    "options": [
      {
        "value": "studio",
        "label": "Photo studio"
      },
      {
        "value": "beach",
        "label": "Beach"
      },
      {
        "value": "rooftop",
        "label": "Urban rooftop"
      },
      {
        "value": "garden",
        "label": "Garden"
      }
    ],
    "default": "studio"
  },
  {
    "id": "script",
    "label": "Photographer's line (optional)",
    "type": "textarea",
    "placeholder": "Leave empty and we will write a natural line for you",
    "help": "Short is better — about 15–25 words fits a 15-second video.",
    "maxLength": 120
  },
  {
    "id": "place",
    "label": "Property",
    "type": "text",
    "placeholder": "e.g. 3BR modern house, Green Hills Residence",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "details",
    "label": "Highlights",
    "type": "textarea",
    "placeholder": "e.g. Open-plan living, private pool, 5 min to toll road",
    "maxLength": 130
  },
  {
    "id": "gender",
    "label": "Agent",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "look",
    "label": "Agent look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "indonesian-hijab",
        "label": "Indonesian, wearing hijab"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  },
  {
    "id": "place",
    "label": "Hotel / villa name",
    "type": "text",
    "placeholder": "e.g. Villa Lembah Ubud",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "details",
    "label": "Highlights",
    "type": "textarea",
    "placeholder": "e.g. Private infinity pool, jungle view, floating breakfast",
    "maxLength": 130
  },
  {
    "id": "gender",
    "label": "Guest",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "look",
    "label": "Guest look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "indonesian-hijab",
        "label": "Indonesian, wearing hijab"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  },
  {
    "id": "place",
    "label": "Destination",
    "type": "text",
    "placeholder": "e.g. Kelingking Beach",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "location",
    "label": "City / location",
    "type": "text",
    "placeholder": "e.g. Nusa Penida, Bali",
    "maxLength": 50
  },
  {
    "id": "details",
    "label": "What to show / do",
    "type": "textarea",
    "placeholder": "e.g. Turquoise water, cliff viewpoint, local snacks",
    "maxLength": 130
  },
  {
    "id": "gender",
    "label": "Traveler",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "age",
    "label": "Traveler age",
    "type": "select",
    "options": [
      {
        "value": "young-adult",
        "label": "20s"
      },
      {
        "value": "adult",
        "label": "30s–40s"
      },
      {
        "value": "mature",
        "label": "50+"
      },
      {
        "value": "teen",
        "label": "Late teens"
      }
    ],
    "default": "young-adult"
  },
  {
    "id": "look",
    "label": "Traveler look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "indonesian-hijab",
        "label": "Indonesian, wearing hijab"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  },
  {
    "id": "place",
    "label": "Place / destination",
    "type": "text",
    "placeholder": "e.g. Padar Island",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "location",
    "label": "City / location",
    "type": "text",
    "placeholder": "e.g. Labuan Bajo, Indonesia",
    "maxLength": 50
  },
  {
    "id": "details",
    "label": "Scenery details",
    "type": "textarea",
    "placeholder": "e.g. Three curved bays, pink sand, turquoise sea",
    "maxLength": 130
  },
  {
    "id": "path",
    "label": "Camera flight",
    "type": "select",
    "options": [
      {
        "value": "rise",
        "label": "Rise up & reveal"
      },
      {
        "value": "forward",
        "label": "Glide forward"
      },
      {
        "value": "orbit",
        "label": "Slow orbit"
      },
      {
        "value": "topdown",
        "label": "Top-down pull-out"
      }
    ],
    "default": "rise"
  },
  {
    "id": "timeOfDay",
    "label": "Lighting",
    "type": "select",
    "options": [
      {
        "value": "day",
        "label": "Soft daylight"
      },
      {
        "value": "golden",
        "label": "Golden hour"
      },
      {
        "value": "night",
        "label": "Night / warm lamps"
      }
    ],
    "default": "golden"
  },
  {
    "id": "place",
    "label": "Shop name",
    "type": "text",
    "placeholder": "e.g. Toko Batik Sekar",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "details",
    "label": "What you sell / why special",
    "type": "textarea",
    "placeholder": "e.g. Handmade batik tulis since 1985, custom orders",
    "maxLength": 120
  },
  {
    "id": "gender",
    "label": "Owner",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "age",
    "label": "Owner age",
    "type": "select",
    "options": [
      {
        "value": "young-adult",
        "label": "20s"
      },
      {
        "value": "adult",
        "label": "30s–40s"
      },
      {
        "value": "mature",
        "label": "50+"
      },
      {
        "value": "teen",
        "label": "Late teens"
      }
    ],
    "default": "adult"
  },
  {
    "id": "look",
    "label": "Owner look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "indonesian-hijab",
        "label": "Indonesian, wearing hijab"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  },
  {
    "id": "script",
    "label": "Custom line to say (optional)",
    "type": "textarea",
    "placeholder": "Leave empty and we will write a natural line for you",
    "help": "Short is better — about 15–25 words fits a 15-second video.",
    "maxLength": 150
  },
  {
    "id": "place",
    "label": "Place / business name",
    "type": "text",
    "placeholder": "e.g. IronHouse Fitness",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "biz",
    "label": "Business type",
    "type": "select",
    "options": [
      {
        "value": "gym",
        "label": "Gym / fitness"
      },
      {
        "value": "clinic",
        "label": "Beauty / aesthetic clinic"
      },
      {
        "value": "salon",
        "label": "Hair salon"
      },
      {
        "value": "barber",
        "label": "Barbershop"
      },
      {
        "value": "spa",
        "label": "Spa & massage"
      },
      {
        "value": "dental",
        "label": "Dental clinic"
      },
      {
        "value": "yoga",
        "label": "Yoga / pilates studio"
      }
    ],
    "default": "gym"
  },
  {
    "id": "details",
    "label": "Services / promo",
    "type": "textarea",
    "placeholder": "e.g. 24-hour access, personal trainers, 50% off first month",
    "maxLength": 120
  },
  {
    "id": "place",
    "label": "Venue name",
    "type": "text",
    "placeholder": "e.g. The Glasshouse Ballroom",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "event",
    "label": "Event setup",
    "type": "select",
    "options": [
      {
        "value": "wedding",
        "label": "Wedding reception"
      },
      {
        "value": "ceremony",
        "label": "Outdoor wedding ceremony"
      },
      {
        "value": "gala",
        "label": "Gala dinner"
      },
      {
        "value": "corporate",
        "label": "Corporate event"
      },
      {
        "value": "birthday",
        "label": "Birthday party"
      }
    ],
    "default": "wedding"
  },
  {
    "id": "details",
    "label": "Highlights",
    "type": "textarea",
    "placeholder": "e.g. 500 guests, crystal chandeliers, garden terrace",
    "maxLength": 130
  },
  {
    "id": "timeOfDay",
    "label": "Lighting",
    "type": "select",
    "options": [
      {
        "value": "day",
        "label": "Soft daylight"
      },
      {
        "value": "golden",
        "label": "Golden hour"
      },
      {
        "value": "night",
        "label": "Night / warm lamps"
      }
    ],
    "default": "night"
  },
  {
    "id": "place",
    "label": "Space name",
    "type": "text",
    "placeholder": "e.g. Hub Kolab Coworking",
    "maxLength": 50,
    "required": true
  },
  {
    "id": "details",
    "label": "Highlights",
    "type": "textarea",
    "placeholder": "e.g. Fast wifi, free coffee, meeting rooms, rooftop",
    "maxLength": 130
  },
  {
    "id": "gender",
    "label": "Host",
    "type": "select",
    "options": [
      {
        "value": "female",
        "label": "Woman"
      },
      {
        "value": "male",
        "label": "Man"
      }
    ],
    "default": "female"
  },
  {
    "id": "look",
    "label": "Host look",
    "type": "select",
    "help": "Used only when you do not upload a face photo.",
    "options": [
      {
        "value": "southeast-asian",
        "label": "Southeast Asian"
      },
      {
        "value": "indonesian-hijab",
        "label": "Indonesian, wearing hijab"
      },
      {
        "value": "east-asian",
        "label": "East Asian"
      },
      {
        "value": "south-asian",
        "label": "South Asian"
      },
      {
        "value": "middle-eastern",
        "label": "Middle Eastern"
      },
      {
        "value": "caucasian",
        "label": "Caucasian"
      },
      {
        "value": "black",
        "label": "Black / African"
      },
      {
        "value": "latino",
        "label": "Latino"
      }
    ],
    "default": "southeast-asian"
  }
]

export const AUTO_CONTENT_IMAGES: AutoContentImageSlot[] = [
  {
    "id": "product",
    "label": "Product photo",
    "hint": "Clear photo of the product / packaging",
    "required": true
  },
  {
    "id": "person",
    "label": "Face / person photo",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "outfit",
    "label": "Outfit / item photo",
    "hint": "The clothing or item to show",
    "required": true
  },
  {
    "id": "person",
    "label": "Face photo (one person)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "logo",
    "label": "Logo",
    "hint": "Optional — brand logo on a plain background"
  },
  {
    "id": "food",
    "label": "Food / drink photo",
    "hint": "Photo of the dish or drink",
    "required": true
  },
  {
    "id": "product",
    "label": "Featured product (optional)",
    "hint": "Optional — e.g. your sauce or seasoning",
    "required": false
  },
  {
    "id": "place",
    "label": "Place photo",
    "hint": "Photo of the room, shop or location"
  },
  {
    "id": "food",
    "label": "Drink photo",
    "hint": "Photo of the dish or drink",
    "required": true
  },
  {
    "id": "food",
    "label": "Drink / bottle photo",
    "hint": "Photo of the dish or drink",
    "required": true
  },
  {
    "id": "person",
    "label": "Face / person photo",
    "hint": "Optional — a clear, front-facing photo of the presenter to animate"
  },
  {
    "id": "food",
    "label": "Finished dish photo (optional)",
    "hint": "Photo of the dish or drink",
    "required": false
  },
  {
    "id": "product",
    "label": "Product photo (optional)",
    "hint": "Clear photo of the product / packaging",
    "required": false
  },
  {
    "id": "product",
    "label": "Finished item / materials photo",
    "hint": "Optional — what the result should look like",
    "required": false
  },
  {
    "id": "place",
    "label": "Gym / place photo",
    "hint": "Optional — the gym or studio"
  },
  {
    "id": "logo",
    "label": "App logo (optional)",
    "hint": "Optional — brand logo on a plain background"
  },
  {
    "id": "product",
    "label": "Item used (optional)",
    "hint": "Optional — the object used in the hack",
    "required": false
  },
  {
    "id": "place",
    "label": "Classroom photo (optional)",
    "hint": "Photo of the room, shop or location"
  },
  {
    "id": "place",
    "label": "Background place (optional)",
    "hint": "Photo of the room, shop or location"
  },
  {
    "id": "logo",
    "label": "Channel / brand logo (optional)",
    "hint": "Optional — brand logo on a plain background"
  },
  {
    "id": "logo",
    "label": "Show logo (optional)",
    "hint": "Optional — brand logo on a plain background"
  },
  {
    "id": "place",
    "label": "Clinic / office photo (optional)",
    "hint": "Photo of the room, shop or location"
  },
  {
    "id": "character",
    "label": "Character reference",
    "hint": "Optional — a drawing or render of your character to animate"
  },
  {
    "id": "character",
    "label": "Mascot design",
    "hint": "Optional — your mascot drawing or render"
  },
  {
    "id": "product",
    "label": "Product photo",
    "hint": "Optional — product to feature in the video",
    "required": false
  },
  {
    "id": "character",
    "label": "Character reference",
    "hint": "Optional — a flat illustration of your character"
  },
  {
    "id": "person",
    "label": "Face / person photo",
    "hint": "Optional — a clear, front-facing photo of the main actor"
  },
  {
    "id": "person",
    "label": "Model face (optional)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "outfit",
    "label": "The new outfit",
    "hint": "The clothing or item to show",
    "required": true
  },
  {
    "id": "product",
    "label": "Perfume bottle photo",
    "hint": "Clear photo of the product / packaging",
    "required": true
  },
  {
    "id": "product",
    "label": "Jewelry / watch photo",
    "hint": "Clear photo of the product / packaging",
    "required": true
  },
  {
    "id": "person",
    "label": "Model (optional, to wear it)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "product",
    "label": "Hair product photo",
    "hint": "Clear photo of the product / packaging",
    "required": true
  },
  {
    "id": "place",
    "label": "Property photo",
    "hint": "Photo of the room, shop or location",
    "required": true
  },
  {
    "id": "person",
    "label": "Agent face (optional)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "place",
    "label": "Room / villa photo",
    "hint": "Photo of the room, shop or location",
    "required": true
  },
  {
    "id": "person",
    "label": "Guest face (optional)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "place",
    "label": "Destination photo (optional)",
    "hint": "Photo of the room, shop or location"
  },
  {
    "id": "person",
    "label": "Traveler face (optional)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "place",
    "label": "Place photo (optional)",
    "hint": "Photo of the room, shop or location"
  },
  {
    "id": "place",
    "label": "Shop photo",
    "hint": "Photo of the room, shop or location",
    "required": true
  },
  {
    "id": "person",
    "label": "Owner face (optional)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "place",
    "label": "Place photo",
    "hint": "Photo of the room, shop or location",
    "required": true
  },
  {
    "id": "person",
    "label": "Staff / owner face (optional)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  },
  {
    "id": "place",
    "label": "Venue photo",
    "hint": "Photo of the room, shop or location",
    "required": true
  },
  {
    "id": "place",
    "label": "Space photo",
    "hint": "Photo of the room, shop or location",
    "required": true
  },
  {
    "id": "person",
    "label": "Host face (optional)",
    "hint": "Optional — a clear, front-facing photo of the presenter"
  }
]

export const AUTO_CONTENT_TEMPLATES: AutoContentTemplate[] = [
  {
    "id": "ugc-vlog-review",
    "category": "ugc",
    "name": "Vlog Product Review",
    "description": "A creator holds your product and chats to the phone camera like a real vlog.",
    "tags": [
      "review",
      "vlog",
      "selfie"
    ],
    "fields": [
      0,
      1,
      2,
      3,
      4,
      5,
      6,
      7
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "ugc-unboxing",
    "category": "ugc",
    "name": "Unboxing",
    "description": "Hands open the package on a table, reveal the product and react to it.",
    "tags": [
      "unboxing",
      "reveal",
      "pov"
    ],
    "fields": [
      0,
      1,
      8,
      3,
      5,
      9,
      10,
      7
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "ugc-fitting-room",
    "category": "ugc",
    "name": "Fitting Room Try-On",
    "description": "Mirror selfie in a store fitting room — trying the outfit on, turning around, showing details.",
    "tags": [
      "fashion",
      "try-on",
      "mirror"
    ],
    "fields": [
      11,
      12,
      13,
      3,
      4,
      5,
      14,
      7
    ],
    "images": [
      2,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "ugc-grwm",
    "category": "ugc",
    "name": "Get Ready With Me",
    "description": "GRWM routine at the mirror where your product is the hero step, chatting casually.",
    "tags": [
      "grwm",
      "routine",
      "beauty"
    ],
    "fields": [
      0,
      1,
      15,
      3,
      5,
      16,
      17,
      7
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "ugc-before-after",
    "category": "ugc",
    "name": "Before & After",
    "description": "Shows the problem first, then the result after using your product — a quick transformation.",
    "tags": [
      "transformation",
      "result",
      "proof"
    ],
    "fields": [
      0,
      1,
      18,
      19,
      3,
      5,
      20,
      7
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "ugc-honest-review",
    "category": "ugc",
    "name": "Honest Testimonial",
    "description": "Close-up talking head giving a calm, honest review — feels like a real customer.",
    "tags": [
      "testimonial",
      "talking head",
      "trust"
    ],
    "fields": [
      0,
      1,
      21,
      3,
      4,
      5,
      9,
      17
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "ugc-day-in-life",
    "category": "ugc",
    "name": "Day in My Life",
    "description": "Quick daily-life vlog moments with your product naturally used along the way.",
    "tags": [
      "vlog",
      "lifestyle",
      "placement"
    ],
    "fields": [
      0,
      1,
      22,
      3,
      4,
      5,
      23
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "ugc-car-review",
    "category": "ugc",
    "name": "Car Selfie Review",
    "description": "Sitting in a parked car, phone on the dashboard, giving a quick honest take.",
    "tags": [
      "car",
      "selfie",
      "review"
    ],
    "fields": [
      0,
      1,
      2,
      3,
      4,
      5,
      24,
      7
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "ugc-street-interview",
    "category": "ugc",
    "name": "Street Interview",
    "description": "A host with a mic stops someone on the street who then praises your product.",
    "tags": [
      "interview",
      "street",
      "mic"
    ],
    "fields": [
      0,
      1,
      25,
      26,
      27,
      4,
      5,
      28
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "ugc-problem-solution",
    "category": "ugc",
    "name": "Problem → Solution Hook",
    "description": "Opens with a relatable frustration, then your product saves the day.",
    "tags": [
      "hook",
      "problem",
      "solution"
    ],
    "fields": [
      0,
      1,
      29,
      30,
      3,
      5,
      6,
      31
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "ugc-asmr-demo",
    "category": "ugc",
    "name": "ASMR Product Demo",
    "description": "Close-up hands, satisfying textures and crisp sounds — no talking.",
    "tags": [
      "asmr",
      "satisfying",
      "close-up"
    ],
    "fields": [
      0,
      1,
      32,
      33,
      24
    ],
    "images": [
      0
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "ugc-haul",
    "category": "ugc",
    "name": "Haul / Favorites",
    "description": "A creator shows off a bag of new finds — your product is the favorite.",
    "tags": [
      "haul",
      "favorites",
      "shopping"
    ],
    "fields": [
      0,
      1,
      34,
      3,
      5,
      6,
      14,
      7
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "ugc-first-impression",
    "category": "ugc",
    "name": "First Impression Reaction",
    "description": "Trying the product for the very first time with a genuine, surprised reaction.",
    "tags": [
      "reaction",
      "first try",
      "taste test"
    ],
    "fields": [
      0,
      1,
      35,
      3,
      4,
      5,
      6
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "ugc-duo-recommend",
    "category": "ugc",
    "name": "Couple / Friends Recommend",
    "description": "Two people side by side hyping your product together in a fun, natural chat.",
    "tags": [
      "duo",
      "friends",
      "couple"
    ],
    "fields": [
      0,
      1,
      26,
      36,
      5,
      9,
      31,
      7
    ],
    "images": [
      0,
      3
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "product-studio-turntable",
    "category": "product",
    "name": "360° Studio Turntable",
    "description": "Your product slowly spins on a turntable in a clean studio — a perfect hero shot.",
    "tags": [
      "360",
      "studio",
      "hero shot"
    ],
    "fields": [
      0,
      1,
      37,
      38,
      39
    ],
    "images": [
      0,
      4
    ],
    "voice": false,
    "defaultRatio": 1,
    "defaultDuration": 8,
    "popular": true
  },
  {
    "id": "product-luxury-reveal",
    "category": "product",
    "name": "Cinematic Luxury Reveal",
    "description": "A dark, elegant reveal with light sweeping across your product — premium ad feel.",
    "tags": [
      "luxury",
      "cinematic",
      "reveal"
    ],
    "fields": [
      0,
      1,
      26,
      40
    ],
    "images": [
      0,
      4
    ],
    "voice": false,
    "defaultRatio": 1,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "product-lifestyle-commercial",
    "category": "product",
    "name": "Lifestyle In-Use Commercial",
    "description": "A real person enjoying your product in everyday life, with a warm voice-over.",
    "tags": [
      "lifestyle",
      "commercial",
      "voice-over"
    ],
    "fields": [
      0,
      1,
      26,
      6,
      24,
      3,
      4,
      5
    ],
    "images": [
      0,
      1,
      4
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "product-tech-reveal",
    "category": "product",
    "name": "Tech Gadget Reveal",
    "description": "Sleek dark-studio reveal with rim light, macro details and a final hero pose.",
    "tags": [
      "tech",
      "gadget",
      "reveal"
    ],
    "fields": [
      0,
      1,
      41,
      42
    ],
    "images": [
      0,
      4
    ],
    "voice": false,
    "defaultRatio": 1,
    "defaultDuration": 10
  },
  {
    "id": "product-liquid-splash",
    "category": "product",
    "name": "Liquid Splash Macro",
    "description": "Slow-motion splashes and droplets around your bottle — great for drinks and cosmetics.",
    "tags": [
      "splash",
      "slow motion",
      "beverage",
      "cosmetics"
    ],
    "fields": [
      0,
      1,
      43,
      38,
      26
    ],
    "images": [
      0,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "product-unbox-hero",
    "category": "product",
    "name": "Unboxing to Hero Shot",
    "description": "The box opens by itself and the product rises into a glowing hero shot — no hands.",
    "tags": [
      "unboxing",
      "packaging",
      "hero shot"
    ],
    "fields": [
      0,
      1,
      44,
      45
    ],
    "images": [
      0,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "product-levitation",
    "category": "product",
    "name": "Floating Levitation",
    "description": "Your product floats in mid-air, surrounded by its ingredients drifting around it.",
    "tags": [
      "floating",
      "levitation",
      "ingredients"
    ],
    "fields": [
      0,
      1,
      46,
      38
    ],
    "images": [
      0,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "product-nature",
    "category": "product",
    "name": "Product in Nature",
    "description": "Your product placed in a breathtaking natural scene with drifting camera moves.",
    "tags": [
      "nature",
      "outdoor",
      "cinematic"
    ],
    "fields": [
      0,
      1,
      47,
      48,
      49
    ],
    "images": [
      0,
      4
    ],
    "voice": false,
    "defaultRatio": 1,
    "defaultDuration": 10
  },
  {
    "id": "product-before-after",
    "category": "product",
    "name": "Before / After Demo",
    "description": "A presenter shows the problem, uses your product, then reveals the result.",
    "tags": [
      "before after",
      "demo",
      "presenter"
    ],
    "fields": [
      0,
      1,
      50,
      51,
      3,
      5,
      17,
      7
    ],
    "images": [
      0,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "product-stop-motion",
    "category": "product",
    "name": "Flat-Lay Stop-Motion",
    "description": "Playful top-down stop-motion: props pop in and arrange around your product.",
    "tags": [
      "stop motion",
      "flat lay",
      "playful"
    ],
    "fields": [
      0,
      1,
      52,
      38
    ],
    "images": [
      0,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "product-voiceover-commercial",
    "category": "product",
    "name": "Narrated TV Commercial",
    "description": "A polished multi-shot commercial with a professional voice-over and call to action.",
    "tags": [
      "commercial",
      "voice-over",
      "tv ad"
    ],
    "fields": [
      0,
      1,
      26,
      53,
      54,
      45,
      17,
      7
    ],
    "images": [
      0,
      4
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15
  },
  {
    "id": "food-asmr-sizzle",
    "category": "food",
    "name": "Sizzle ASMR Close-Up",
    "description": "Macro close-ups of sizzling, steaming, crunchy food with crisp ASMR sounds.",
    "tags": [
      "asmr",
      "sizzle",
      "close-up"
    ],
    "fields": [
      55,
      56,
      57,
      42
    ],
    "images": [
      5,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8,
    "popular": true
  },
  {
    "id": "food-recipe-overhead",
    "category": "food",
    "name": "Overhead Quick Recipe",
    "description": "Top-down hands-only recipe video: ingredients go in fast, ending on the finished dish.",
    "tags": [
      "recipe",
      "overhead",
      "cooking"
    ],
    "fields": [
      55,
      58,
      59,
      24
    ],
    "images": [
      5,
      6
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "food-street-vendor",
    "category": "food",
    "name": "Street Food Vendor Promo",
    "description": "A lively vendor cooks at the stall and invites customers — authentic street vibe.",
    "tags": [
      "street food",
      "vendor",
      "local"
    ],
    "fields": [
      60,
      55,
      61,
      3,
      5,
      17,
      7
    ],
    "images": [
      5,
      1,
      7
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "food-barista-latte",
    "category": "food",
    "name": "Barista Latte Art",
    "description": "Espresso pour, milk steaming and latte art forming in a cozy café — pure café ASMR.",
    "tags": [
      "coffee",
      "barista",
      "café"
    ],
    "fields": [
      62,
      63,
      26,
      24
    ],
    "images": [
      8,
      7,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "food-restaurant-host",
    "category": "food",
    "name": "Restaurant Walkthrough with Host",
    "description": "A host walks in, shows the vibe and signature dish, then takes a happy bite.",
    "tags": [
      "restaurant",
      "host",
      "promo"
    ],
    "fields": [
      64,
      61,
      65,
      3,
      5,
      17,
      7
    ],
    "images": [
      5,
      7,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "food-taste-test",
    "category": "food",
    "name": "Taste Test Reaction",
    "description": "Mukbang-style first bite and honest, delighted reaction straight to camera.",
    "tags": [
      "mukbang",
      "reaction",
      "taste test"
    ],
    "fields": [
      55,
      56,
      66,
      3,
      4,
      5,
      14,
      17
    ],
    "images": [
      5,
      1
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "food-drink-pour",
    "category": "food",
    "name": "Drink Pour & Splash",
    "description": "Ice drops, a slow-motion pour and frosty condensation — irresistible drink shot.",
    "tags": [
      "drink",
      "pour",
      "splash"
    ],
    "fields": [
      67,
      68,
      69,
      38
    ],
    "images": [
      9,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "food-dessert-slowmo",
    "category": "food",
    "name": "Dessert Slow Motion",
    "description": "Chocolate drizzle, sugar dust and soft cuts in dreamy slow motion.",
    "tags": [
      "dessert",
      "slow motion",
      "sweet"
    ],
    "fields": [
      55,
      56,
      70,
      45
    ],
    "images": [
      5,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "food-menu-launch",
    "category": "food",
    "name": "New Menu Launch",
    "description": "Hype announcement of a new menu item with dramatic food shots and a voice-over.",
    "tags": [
      "new menu",
      "launch",
      "promo"
    ],
    "fields": [
      71,
      72,
      73,
      26,
      14,
      17,
      7
    ],
    "images": [
      5,
      7,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "tutorial-product-howto",
    "category": "tutorial",
    "name": "Product How-to Demo",
    "description": "A presenter shows step by step how to use your product, with close-up hand shots.",
    "tags": [
      "how-to",
      "demo",
      "product"
    ],
    "fields": [
      68,
      1,
      74,
      75,
      3,
      4,
      5,
      20
    ],
    "images": [
      0,
      10
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "tutorial-recipe",
    "category": "tutorial",
    "name": "Quick Recipe Step-by-Step",
    "description": "Fast-paced cooking tutorial: ingredients, overhead hand shots and the final plated dish.",
    "tags": [
      "recipe",
      "cooking",
      "food"
    ],
    "fields": [
      76,
      77,
      75,
      3,
      5,
      10
    ],
    "images": [
      11,
      10
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "tutorial-beauty",
    "category": "tutorial",
    "name": "Makeup & Skincare Tutorial",
    "description": "Mirror-style beauty tutorial: apply each step on camera with a natural before–after feel.",
    "tags": [
      "makeup",
      "skincare",
      "beauty"
    ],
    "fields": [
      78,
      79,
      80,
      75,
      4,
      5,
      24
    ],
    "images": [
      12,
      10
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "tutorial-diy",
    "category": "tutorial",
    "name": "DIY & Craft Guide",
    "description": "Hands-on craft or home DIY project from raw materials to the finished piece.",
    "tags": [
      "diy",
      "craft",
      "handmade"
    ],
    "fields": [
      81,
      82,
      75,
      3,
      5,
      24
    ],
    "images": [
      13,
      10
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "tutorial-fitness",
    "category": "tutorial",
    "name": "Exercise Demo with Trainer",
    "description": "A fit trainer demonstrates an exercise with correct form and quick coaching cues.",
    "tags": [
      "fitness",
      "workout",
      "trainer"
    ],
    "fields": [
      83,
      84,
      75,
      3,
      4,
      5,
      85
    ],
    "images": [
      10,
      14
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "tutorial-app-screen",
    "category": "tutorial",
    "name": "App & Phone Tutorial",
    "description": "A presenter holds a phone and taps through an app feature, pointing at the screen.",
    "tags": [
      "app",
      "phone",
      "tech"
    ],
    "fields": [
      86,
      87,
      88,
      75,
      3,
      5,
      89
    ],
    "images": [
      10,
      15
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "tutorial-life-hack",
    "category": "tutorial",
    "name": "Quick Life Hack",
    "description": "A snappy “did you know?” trick shown in seconds with a satisfying result.",
    "tags": [
      "life hack",
      "tips",
      "viral"
    ],
    "fields": [
      90,
      91,
      75,
      92,
      3,
      5,
      31
    ],
    "images": [
      16,
      10
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "tutorial-whiteboard",
    "category": "tutorial",
    "name": "Whiteboard Lesson",
    "description": "A teacher explains a concept at a whiteboard with simple diagrams and arrows.",
    "tags": [
      "study",
      "education",
      "teacher"
    ],
    "fields": [
      93,
      94,
      75,
      3,
      4,
      5
    ],
    "images": [
      10,
      17
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15
  },
  {
    "id": "tutorial-unbox-setup",
    "category": "tutorial",
    "name": "Unboxing & Setup Guide",
    "description": "Open the box, show what is inside and set the product up step by step.",
    "tags": [
      "unboxing",
      "setup",
      "gadget"
    ],
    "fields": [
      68,
      1,
      95,
      75,
      3,
      5,
      89
    ],
    "images": [
      0,
      10
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "talking-explainer",
    "category": "talking",
    "name": "Explainer to Camera",
    "description": "A presenter explains a topic straight to camera in a clear, engaging way.",
    "tags": [
      "explainer",
      "talking head",
      "education"
    ],
    "fields": [
      96,
      97,
      75,
      3,
      4,
      5,
      10,
      89
    ],
    "images": [
      10,
      18
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "talking-news-anchor",
    "category": "talking",
    "name": "News Anchor Desk",
    "description": "A professional anchor delivers your news or update from a TV-style studio desk.",
    "tags": [
      "news",
      "anchor",
      "broadcast"
    ],
    "fields": [
      98,
      99,
      100,
      75,
      3,
      101,
      5
    ],
    "images": [
      10,
      19
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "talking-podcast",
    "category": "talking",
    "name": "Podcast Studio Clip",
    "description": "A podcast host speaks into a studio microphone — the perfect clip-style moment.",
    "tags": [
      "podcast",
      "studio",
      "clip"
    ],
    "fields": [
      102,
      103,
      75,
      3,
      4,
      5,
      104
    ],
    "images": [
      10,
      20
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15
  },
  {
    "id": "talking-founder-story",
    "category": "talking",
    "name": "Founder Brand Story",
    "description": "The founder shares why the brand started — authentic, warm and personal.",
    "tags": [
      "founder",
      "brand story",
      "about us"
    ],
    "fields": [
      0,
      105,
      75,
      3,
      101,
      5,
      89
    ],
    "images": [
      10,
      4,
      12
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "talking-testimonial",
    "category": "talking",
    "name": "Customer Testimonial",
    "description": "A happy customer shares their honest experience with your product or service.",
    "tags": [
      "testimonial",
      "review",
      "social proof"
    ],
    "fields": [
      68,
      106,
      107,
      75,
      3,
      4,
      5,
      9
    ],
    "images": [
      10,
      12
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "talking-motivation",
    "category": "talking",
    "name": "Motivational Speech",
    "description": "A powerful, cinematic motivational message delivered with conviction.",
    "tags": [
      "motivation",
      "inspiration",
      "speech"
    ],
    "fields": [
      108,
      75,
      3,
      4,
      5,
      48,
      45
    ],
    "images": [
      10,
      18
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "talking-lecture",
    "category": "talking",
    "name": "Teacher Lecture",
    "description": "A teacher or lecturer explains a lesson in front of a class or lecture hall.",
    "tags": [
      "lecture",
      "teacher",
      "education"
    ],
    "fields": [
      109,
      110,
      75,
      3,
      101,
      5
    ],
    "images": [
      10,
      17
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15
  },
  {
    "id": "talking-faq",
    "category": "talking",
    "name": "FAQ / Customer Service Answer",
    "description": "A friendly support rep answers a common customer question clearly and kindly.",
    "tags": [
      "faq",
      "customer service",
      "support"
    ],
    "fields": [
      0,
      111,
      112,
      7,
      75,
      3,
      5
    ],
    "images": [
      10,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "talking-reflection",
    "category": "talking",
    "name": "Inspirational Reflection",
    "description": "A calm, respectful short reflection on faith, gratitude or life — gentle and sincere.",
    "tags": [
      "reflection",
      "inspiration",
      "faith"
    ],
    "fields": [
      113,
      75,
      3,
      101,
      5,
      48
    ],
    "images": [
      10,
      18
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "talking-announcement",
    "category": "talking",
    "name": "Spokesperson Announcement",
    "description": "A confident spokesperson announces your launch, promo or event.",
    "tags": [
      "announcement",
      "promo",
      "spokesperson"
    ],
    "fields": [
      0,
      114,
      115,
      7,
      75,
      3,
      5,
      14
    ],
    "images": [
      10,
      4,
      12
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "talking-expert-advice",
    "category": "talking",
    "name": "Doctor / Expert Advice",
    "description": "A professional shares general tips from their office or clinic — calm and credible.",
    "tags": [
      "expert",
      "doctor",
      "advice"
    ],
    "fields": [
      116,
      117,
      118,
      75,
      3,
      101,
      5
    ],
    "images": [
      10,
      21
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "animation-3d-feature-scene",
    "category": "animation",
    "name": "3D Animated Movie Scene",
    "description": "A charming scene in polished 3D animated-feature style with expressive characters.",
    "tags": [
      "3D",
      "cartoon",
      "cinematic"
    ],
    "fields": [
      119,
      120,
      121,
      10,
      122
    ],
    "images": [
      22
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "animation-brand-mascot",
    "category": "animation",
    "name": "Brand Mascot Ad",
    "description": "Your brand mascot comes alive in 3D to show off the product and deliver the call to action.",
    "tags": [
      "mascot",
      "ad",
      "3D"
    ],
    "fields": [
      0,
      123,
      124,
      125,
      126,
      14
    ],
    "images": [
      23,
      24,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "animation-kids-storybook",
    "category": "animation",
    "name": "Kids Storybook with a Moral",
    "description": "A soft watercolor picture-book story with a gentle narrator and a lesson for kids.",
    "tags": [
      "kids",
      "storybook",
      "moral"
    ],
    "fields": [
      127,
      128,
      129,
      122
    ],
    "images": [
      22
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15
  },
  {
    "id": "animation-product-explainer",
    "category": "animation",
    "name": "3D Product Explainer",
    "description": "Motion-graphic infographic that explains how your product works, with voice-over.",
    "tags": [
      "explainer",
      "motion graphics",
      "product"
    ],
    "fields": [
      0,
      1,
      130,
      53,
      126
    ],
    "images": [
      24,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "animation-anime-opening",
    "category": "animation",
    "name": "Anime Opening Scene",
    "description": "An epic hand-drawn anime-style opening sequence with dynamic camera moves and music.",
    "tags": [
      "anime",
      "epic",
      "music"
    ],
    "fields": [
      131,
      132,
      121,
      133
    ],
    "images": [
      22
    ],
    "voice": false,
    "defaultRatio": 1,
    "defaultDuration": 10
  },
  {
    "id": "animation-clay-product",
    "category": "animation",
    "name": "Clay Stop-Motion Product",
    "description": "A handmade claymation world built around your product — playful, tactile and charming.",
    "tags": [
      "claymation",
      "stop-motion",
      "product"
    ],
    "fields": [
      0,
      1,
      134,
      31
    ],
    "images": [
      24,
      4
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "animation-flat-explainer",
    "category": "animation",
    "name": "2D Flat Explainer",
    "description": "Rich flat-vector explainer with glowing colors, a tiny guide character and a calm narrator.",
    "tags": [
      "2D",
      "explainer",
      "education"
    ],
    "fields": [
      135,
      136,
      137,
      138,
      126
    ],
    "images": [
      25,
      4
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15
  },
  {
    "id": "animation-science-explainer",
    "category": "animation",
    "name": "Science & Nature Explainer",
    "description": "Flat-vector science story that zooms from human scale to atoms or galaxies, with a curious narrator.",
    "tags": [
      "science",
      "education",
      "vector"
    ],
    "fields": [
      139,
      140,
      138,
      141
    ],
    "images": [],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "animation-vector-brand-explainer",
    "category": "animation",
    "name": "Vector Brand Explainer",
    "description": "Your product or service explained in a rich flat-vector style with tiny characters and a narrator.",
    "tags": [
      "explainer",
      "vector",
      "brand"
    ],
    "fields": [
      0,
      1,
      142,
      143,
      138,
      144
    ],
    "images": [
      24,
      4
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15
  },
  {
    "id": "animation-paper-cutout",
    "category": "animation",
    "name": "Paper Cut-Out Story",
    "description": "Layered paper-craft animation with handmade textures and a warm narrated story.",
    "tags": [
      "paper craft",
      "handmade",
      "story"
    ],
    "fields": [
      145,
      146,
      147
    ],
    "images": [
      22
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "animation-pixel-art",
    "category": "animation",
    "name": "Pixel Art Game Scene",
    "description": "Retro pixel-art video-game scene with chiptune music and a side-scrolling hero.",
    "tags": [
      "pixel art",
      "retro",
      "game"
    ],
    "fields": [
      148,
      149,
      150
    ],
    "images": [
      22
    ],
    "voice": false,
    "defaultRatio": 1,
    "defaultDuration": 8
  },
  {
    "id": "animation-talking-product",
    "category": "animation",
    "name": "Talking Product Character",
    "description": "Your product comes alive with a cute face and talks directly to viewers.",
    "tags": [
      "talking object",
      "product",
      "funny"
    ],
    "fields": [
      0,
      1,
      125,
      122,
      126,
      31
    ],
    "images": [
      24,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "story-pov",
    "category": "story",
    "name": "POV Moment",
    "description": "A relatable first-person \"POV:\" moment that viewers instantly recognize.",
    "tags": [
      "POV",
      "relatable",
      "trend"
    ],
    "fields": [
      151,
      152,
      9,
      31,
      122
    ],
    "images": [
      26
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "story-comedy-skit",
    "category": "story",
    "name": "Comedy Skit",
    "description": "A two-person comedy skit with a setup, a funny escalation and a punchline.",
    "tags": [
      "comedy",
      "skit",
      "funny"
    ],
    "fields": [
      153,
      152,
      154,
      155,
      122
    ],
    "images": [
      26
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "story-drama-cliffhanger",
    "category": "story",
    "name": "Short Drama Cliffhanger",
    "description": "A mini-drama episode with high emotion that ends on a shocking cliffhanger.",
    "tags": [
      "drama",
      "cliffhanger",
      "series"
    ],
    "fields": [
      156,
      152,
      157,
      158,
      42,
      122
    ],
    "images": [
      26
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "story-plot-twist",
    "category": "story",
    "name": "Plot Twist",
    "description": "Builds a normal-looking situation, then flips it with an unexpected twist ending.",
    "tags": [
      "twist",
      "surprise",
      "story"
    ],
    "fields": [
      159,
      160,
      152,
      9,
      31
    ],
    "images": [
      26
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "story-expectation-reality",
    "category": "story",
    "name": "Expectation vs Reality",
    "description": "Split comparison: the dreamy expectation versus the funny, messy reality.",
    "tags": [
      "comparison",
      "funny",
      "relatable"
    ],
    "fields": [
      161,
      162,
      163,
      152
    ],
    "images": [
      26
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "story-office-school",
    "category": "story",
    "name": "Relatable Office / School Skit",
    "description": "Everyday office or campus moments everyone has lived through, played for laughs.",
    "tags": [
      "office",
      "school",
      "relatable"
    ],
    "fields": [
      164,
      165,
      152,
      166,
      122
    ],
    "images": [
      26
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "story-horror-teaser",
    "category": "story",
    "name": "Horror Teaser",
    "description": "A creepy, suspenseful short with slow tension and a jump-scare ending.",
    "tags": [
      "horror",
      "suspense",
      "mystery"
    ],
    "fields": [
      167,
      168,
      152,
      122
    ],
    "images": [
      26
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "story-wholesome",
    "category": "story",
    "name": "Wholesome Moment",
    "description": "A heartwarming little story — kindness, family or friendship — that makes people smile.",
    "tags": [
      "wholesome",
      "emotional",
      "kindness"
    ],
    "fields": [
      169,
      152,
      170,
      171,
      122
    ],
    "images": [
      26
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "story-transformation",
    "category": "story",
    "name": "Transformation Glow-Up",
    "description": "The viral before → after transition on the beat drop, optionally with your product.",
    "tags": [
      "glow up",
      "transition",
      "trend"
    ],
    "fields": [
      172,
      173,
      152,
      68,
      123
    ],
    "images": [
      26,
      24
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "fashion-catwalk-show",
    "category": "fashion",
    "name": "Catwalk Show",
    "description": "A model walks your outfit down a fashion-show catwalk with flashing cameras.",
    "tags": [
      "catwalk",
      "fashion show",
      "outfit"
    ],
    "fields": [
      174,
      175,
      176,
      177,
      178,
      45
    ],
    "images": [
      2,
      27
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "fashion-street-lookbook",
    "category": "fashion",
    "name": "Street Style Lookbook",
    "description": "Confident street-style walk through the city wearing your outfit — lookbook vibes.",
    "tags": [
      "lookbook",
      "street style",
      "OOTD"
    ],
    "fields": [
      174,
      179,
      177,
      180,
      178,
      48
    ],
    "images": [
      2,
      27
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "fashion-outfit-transition",
    "category": "fashion",
    "name": "Outfit Change Transition",
    "description": "Casual clothes to your outfit in one snappy transition on the beat drop.",
    "tags": [
      "transition",
      "glow up",
      "OOTD"
    ],
    "fields": [
      174,
      181,
      182,
      183,
      177,
      178
    ],
    "images": [
      28,
      27
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8,
    "popular": true
  },
  {
    "id": "fashion-modest-showcase",
    "category": "fashion",
    "name": "Modest & Hijab Fashion",
    "description": "An elegant hijabi model presents your modest outfit and talks about it.",
    "tags": [
      "hijab",
      "modest",
      "muslimah"
    ],
    "fields": [
      0,
      184,
      185,
      180,
      54,
      75,
      7
    ],
    "images": [
      2,
      27,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "fashion-skincare-asmr",
    "category": "fashion",
    "name": "Skincare Routine ASMR",
    "description": "Calming close-up skincare routine with satisfying textures and ASMR sounds.",
    "tags": [
      "skincare",
      "ASMR",
      "routine"
    ],
    "fields": [
      0,
      186,
      187,
      3,
      180,
      178,
      24
    ],
    "images": [
      0,
      27
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "fashion-makeup-swatch",
    "category": "fashion",
    "name": "Lipstick & Makeup Swatch",
    "description": "Macro close-up swatches showing the true color and texture of your makeup.",
    "tags": [
      "lipstick",
      "swatch",
      "makeup"
    ],
    "fields": [
      0,
      188,
      189,
      190,
      191,
      39
    ],
    "images": [
      0,
      27
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "fashion-perfume-cinematic",
    "category": "fashion",
    "name": "Perfume Cinematic",
    "description": "A dreamy, high-end fragrance commercial built around your perfume bottle.",
    "tags": [
      "perfume",
      "fragrance",
      "luxury"
    ],
    "fields": [
      0,
      192,
      193,
      194,
      45
    ],
    "images": [
      29,
      27
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "fashion-jewelry-macro",
    "category": "fashion",
    "name": "Jewelry & Watch Macro",
    "description": "Glittering macro shots of your jewelry or watch with slow, luxurious light play.",
    "tags": [
      "jewelry",
      "watch",
      "macro"
    ],
    "fields": [
      0,
      195,
      196,
      197,
      42
    ],
    "images": [
      30,
      31
    ],
    "voice": false,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "fashion-hair-flip",
    "category": "fashion",
    "name": "Glossy Hair Flip",
    "description": "Slow-motion hair flip showing shiny, healthy hair — perfect for hair-care brands.",
    "tags": [
      "haircare",
      "shampoo",
      "slow motion"
    ],
    "fields": [
      0,
      198,
      199,
      200,
      201,
      202
    ],
    "images": [
      32,
      27
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 8
  },
  {
    "id": "fashion-photoshoot-bts",
    "category": "fashion",
    "name": "Photoshoot Behind the Scenes",
    "description": "BTS of a pro photoshoot: flashes, posing and a photographer hyping your outfit.",
    "tags": [
      "BTS",
      "photoshoot",
      "editorial"
    ],
    "fields": [
      174,
      203,
      204,
      177,
      178,
      205
    ],
    "images": [
      2,
      27
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10
  },
  {
    "id": "place-property-tour",
    "category": "place",
    "name": "Property Tour with Agent",
    "description": "A friendly agent walks viewers through your house or apartment, room by room.",
    "tags": [
      "real estate",
      "house tour",
      "listing"
    ],
    "fields": [
      206,
      61,
      207,
      208,
      209,
      75,
      7
    ],
    "images": [
      33,
      34,
      4
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15,
    "popular": true
  },
  {
    "id": "place-hotel-room-tour",
    "category": "place",
    "name": "Hotel & Villa Room Tour",
    "description": "A guest happily tours your hotel room or villa — bed, view, bathroom, pool.",
    "tags": [
      "hotel",
      "villa",
      "staycation"
    ],
    "fields": [
      210,
      61,
      211,
      212,
      213,
      24,
      75
    ],
    "images": [
      35,
      36
    ],
    "voice": true,
    "defaultRatio": 1,
    "defaultDuration": 15
  },
  {
    "id": "place-travel-vlog",
    "category": "place",
    "name": "Travel Destination Vlog",
    "description": "An excited traveler vlogs their visit to your destination, selfie-style.",
    "tags": [
      "travel",
      "vlog",
      "tourism"
    ],
    "fields": [
      214,
      215,
      216,
      217,
      218,
      219,
      75
    ],
    "images": [
      37,
      38
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "place-aerial-reveal",
    "category": "place",
    "name": "Aerial Destination Reveal",
    "description": "A sweeping aerial camera flight that reveals your destination or property.",
    "tags": [
      "aerial",
      "landscape",
      "cinematic"
    ],
    "fields": [
      220,
      221,
      222,
      223,
      224
    ],
    "images": [
      39
    ],
    "voice": false,
    "defaultRatio": 1,
    "defaultDuration": 10,
    "popular": true
  },
  {
    "id": "place-shop-owner-promo",
    "category": "place",
    "name": "Local Shop Owner Promo",
    "description": "The proud owner welcomes customers into your shop and shares what makes it special.",
    "tags": [
      "UMKM",
      "small business",
      "shop"
    ],
    "fields": [
      225,
      61,
      226,
      227,
      228,
      229,
      230,
      7
    ],
    "images": [
      40,
      41,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "place-service-promo",
    "category": "place",
    "name": "Gym, Clinic & Salon Promo",
    "description": "Energetic promo of your gym, clinic, salon or spa with real customers in action.",
    "tags": [
      "gym",
      "clinic",
      "salon"
    ],
    "fields": [
      231,
      232,
      61,
      233,
      14,
      7
    ],
    "images": [
      42,
      43,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  },
  {
    "id": "place-venue-showcase",
    "category": "place",
    "name": "Event & Wedding Venue",
    "description": "Elegant cinematic glide through your venue, dressed for a wedding or event.",
    "tags": [
      "wedding",
      "venue",
      "event"
    ],
    "fields": [
      234,
      235,
      61,
      236,
      237
    ],
    "images": [
      44,
      4
    ],
    "voice": false,
    "defaultRatio": 1,
    "defaultDuration": 10
  },
  {
    "id": "place-coworking-tour",
    "category": "place",
    "name": "Coworking & Office Tour",
    "description": "A community host gives a quick, upbeat tour of your coworking space or office.",
    "tags": [
      "coworking",
      "office",
      "workspace"
    ],
    "fields": [
      238,
      61,
      239,
      240,
      241,
      75
    ],
    "images": [
      45,
      46,
      4
    ],
    "voice": true,
    "defaultRatio": 2,
    "defaultDuration": 15
  }
]
