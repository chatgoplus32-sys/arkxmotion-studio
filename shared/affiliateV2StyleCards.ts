// ─── Kartu gaya dan bank background Affiliate Automation V2 ─────────────
// Fase 1 Paket 3 (29 Des 2026). Enam kartu gaya MVP sebagai data berversi,
// dibaca frontend, backend, perencana angle (Paket 5), mesin naskah
// (Paket 6), dan test dari satu sumber. Kartu diterjemahkan dari staging
// gaya lama sesuai pemetaan yang disetujui user, bukan mengimpor modul lama,
// agar jalur lama yang nonaktif tidak ikut berubah. Gaya tanpa kartu lengkap
// tidak boleh dirilis; flag per gaya Paket 1 adalah saklar rilisnya dan
// tetap mati. Batch yang sudah berjalan memakai versi kartu saat submit.
// Setiap kartu menyatakan minimal 4 jenis hook: jarak jenis hook yang sama
// minimal 4 video pada batch 15 (Paket 5) mustahil dipenuhi subset 3 jenis.
import type { AffiliateV2Style } from './affiliateV2Styles.js'
import type { AffiliateV2Category } from './affiliateV2TruthSheet.js'

/** Mode terlihat blueprint Bagian 7. MVP memakai tiga mode pertama. */
export const AFFILIATE_V2_VISIBLE_MODES = [
  'face_product',
  'pov_hands',
  'product_only',
  'face_only',
  'try_on',
  'activity',
] as const
export type AffiliateV2VisibleMode = (typeof AFFILIATE_V2_VISIBLE_MODES)[number]

export type AffiliateV2Voice = 'dialog_langsung' | 'voiceover'

/** Foto wajah hanya diminta untuk mode yang menampilkan wajah/badan. */
export function affiliateV2ModeNeedsFacePhoto(mode: AffiliateV2VisibleMode): boolean {
  return mode === 'face_product' || mode === 'face_only' || mode === 'try_on' || mode === 'activity'
}

export function affiliateV2ModeVoice(mode: AffiliateV2VisibleMode): AffiliateV2Voice {
  return mode === 'face_product' || mode === 'face_only' ? 'dialog_langsung' : 'voiceover'
}

/** Jenis hook blueprint Bagian 8. */
export const AFFILIATE_V2_HOOK_TYPES = [
  'pertanyaan_penasaran',
  'pernyataan_greget',
  'pengakuan_nyesel',
  'larangan',
  'tantangan',
  'perbandingan',
  'angka_alasan',
  'situasi_relatable',
  'mitos',
  'rahasia_kecil',
] as const
export type AffiliateV2HookType = (typeof AFFILIATE_V2_HOOK_TYPES)[number]

/** Emosi blueprint Bagian 8. FOMO ringan adalah emosi tampil, bukan frasa kelangkaan. */
export const AFFILIATE_V2_EMOTIONS = [
  'penasaran',
  'greget',
  'kaget',
  'empati',
  'lucu',
  'lega',
  'fomo_ringan',
] as const
export type AffiliateV2Emotion = (typeof AFFILIATE_V2_EMOTIONS)[number]

export interface AffiliateV2Beat {
  key: 'hook' | 'isi' | 'cta'
  start_sec: number
  end_sec: number
  /** Tujuan kalimat beat ini. */
  purpose: string
  /** Aksi visual yang menyertai beat ini. */
  visual_action: string
}

export interface AffiliateV2StyleCard {
  key: AffiliateV2Style
  /** Label ramah pemula bahasa Indonesia untuk UI. */
  label: string
  /** Penjelasan satu kalimat untuk UI. */
  description: string
  version: number
  visible_modes: AffiliateV2VisibleMode[]
  default_mode: AffiliateV2VisibleMode
  /** Mode yang menyusul fase berikutnya, belum ditawarkan di MVP. */
  planned_modes: AffiliateV2VisibleMode[]
  needs_face_photo_by_mode: Partial<Record<AffiliateV2VisibleMode, boolean>>
  voice_by_mode: Partial<Record<AffiliateV2VisibleMode, AffiliateV2Voice>>
  beats: AffiliateV2Beat[]
  allowed_actions: string[]
  /** Rincian aksi memakai per kategori (pov_pakai dan demo_cara_pakai). */
  actions_by_category?: Partial<Record<AffiliateV2Category, string[]>>
  forbidden_actions: string[]
  hook_types: AffiliateV2HookType[]
  /** Contoh bentuk kalimat per jenis hook, tanpa sapaan/klaim/kelangkaan. */
  hook_examples: Partial<Record<AffiliateV2HookType, string[]>>
  background_tags: string[]
  category_rules: {
    allowed_categories: AffiliateV2Category[]
    notes: Partial<Record<AffiliateV2Category, string>>
  }
  emotion_range: AffiliateV2Emotion[]
  staging_by_mode: Partial<Record<AffiliateV2VisibleMode, string>>
  /** Kunci flag per gaya Paket 1 yang menggerbangi rilis gaya ini. */
  release_flag: AffiliateV2Style
  /** Urutan rilis di antara enam gaya MVP; racun_live paling akhir. */
  release_order: number
  /** Gaya lama yang menjadi fondasi kartu ini menurut pemetaan disetujui. */
  source_old_styles: string[]
  /** false untuk kartu baru yang belum terbukti dari kode lama. */
  proven_from_old_code: boolean
}

const ALL_CATEGORIES: AffiliateV2Category[] = [
  'fashion',
  'skincare_beauty',
  'makanan_minuman',
  'home_living',
  'gadget_elektronik',
  'ibu_bayi',
  'kesehatan',
  'lainnya',
]

const STAGING_FACE_PRODUCT =
  'Presenter menghadap kamera dan berbicara langsung, produk dipegang di samping wajah di dalam safe zone tengah, mulut terlihat jelas, produk terlihat sejak frame pertama.'
const STAGING_POV_HANDS =
  'Hanya sepasang tangan dan produk yang terlihat dari sudut pandang pemakai, wajah dan badan tidak tampil, produk menjadi pusat frame.'
const STAGING_PRODUCT_ONLY =
  'Hanya produk yang terlihat di permukaan bersih tanpa tangan dan tanpa orang, detail produk menjadi pusat frame.'

function beats(isiPurpose: string, isiVisual: string, hookVisual: string): AffiliateV2Beat[] {
  return [
    {
      key: 'hook',
      start_sec: 0,
      end_sec: 3,
      purpose: 'Hook tanpa sapaan yang membuka rasa penasaran atau masalah.',
      visual_action: hookVisual,
    },
    { key: 'isi', start_sec: 3, end_sec: 12, purpose: isiPurpose, visual_action: isiVisual },
    {
      key: 'cta',
      start_sec: 12,
      end_sec: 15,
      purpose: 'CTA bank per platform tepat sekali sebagai kalimat terakhir, tanpa kalimat sesudahnya.',
      visual_action: 'Produk ditunjukkan jelas ke kamera, gerakan melambat, frame akhir bersih.',
    },
  ]
}

export const AFFILIATE_V2_STYLE_CARDS: Record<AffiliateV2Style, AffiliateV2StyleCard> = {
  review_kamera: {
    key: 'review_kamera',
    label: 'Review langsung ke kamera',
    description: 'Kamu bicara ke kamera sambil menunjukkan produk dari dekat.',
    version: 1,
    visible_modes: ['face_product'],
    default_mode: 'face_product',
    planned_modes: [],
    needs_face_photo_by_mode: { face_product: true },
    voice_by_mode: { face_product: 'dialog_langsung' },
    beats: beats(
      'Sebut produk dan satu fitur terlihat, lalu satu keunggulan dari klaim terkonfirmasi truth sheet.',
      'Memutar produk perlahan menunjukkan detail sambil tetap menghadap kamera.',
      'Produk diangkat di samping wajah sejak frame pertama.',
    ),
    allowed_actions: [
      'memegang produk di samping wajah',
      'memutar produk menunjukkan sisi lain',
      'menunjuk detail produk dengan jari',
      'mendekatkan produk ke kamera sebentar',
      'gestur hitung ringan dengan jari',
      'mengangguk sambil menunjukkan produk',
      'mengetuk ringan badan produk',
      'memiringkan produk menangkap cahaya',
    ],
    forbidden_actions: [
      'menutupi mulut dengan produk',
      'membelakangi kamera',
      'berpindah tempat di tengah video',
      'aksi memakai yang rumit',
      'menunjukkan produk lain atau merek lain',
    ],
    hook_types: ['pertanyaan_penasaran', 'pernyataan_greget', 'rahasia_kecil', 'angka_alasan'],
    hook_examples: {
      pertanyaan_penasaran: ['Kenapa detail kecil ini sering kelewat pas milih produk?'],
      pernyataan_greget: ['Detail sekecil ini ternyata ngaruh ke rasa pakainya.'],
      rahasia_kecil: ['Ada satu detail yang jarang ditunjukin pas review produk ini.'],
      angka_alasan: ['Tiga detail yang bisa dicek langsung dari dekat.'],
    },
    background_tags: ['terang', 'santai', 'rumahan', 'ceria'],
    category_rules: {
      allowed_categories: ALL_CATEGORIES,
      notes: {
        kesehatan: 'Tanpa janji hasil; sebut cara pakai umum dan fitur terlihat saja.',
        ibu_bayi: 'Tanpa klaim keamanan atau medis tanpa bukti di truth sheet.',
      },
    },
    emotion_range: ['penasaran', 'greget', 'kaget', 'lega'],
    staging_by_mode: { face_product: STAGING_FACE_PRODUCT },
    release_flag: 'review_kamera',
    release_order: 1,
    source_old_styles: ['UGC Product', 'Product Review'],
    proven_from_old_code: true,
  },
  pov_pakai: {
    key: 'pov_pakai',
    label: 'POV pakai produk',
    description: 'Hanya tanganmu yang terlihat sedang memakai produk, tanpa wajah.',
    version: 1,
    visible_modes: ['pov_hands'],
    default_mode: 'pov_hands',
    planned_modes: [],
    needs_face_photo_by_mode: { pov_hands: false },
    voice_by_mode: { pov_hands: 'voiceover' },
    beats: beats(
      'Tangan memakai produk dalam rutinitas nyata, kemudahan yang terlihat kamera tanpa klaim hasil.',
      'Aksi memakai per kategori dilakukan perlahan dan jelas terlihat.',
      'Tangan mengambil produk dari permukaan di awal rutinitas.',
    ),
    allowed_actions: [
      'mengambil produk dari meja',
      'membuka tutup produk',
      'memakai produk sesuai rutinitas',
      'menunjukkan detail dari dekat',
      'meletakkan produk kembali dengan rapi',
      'memutar produk di tangan',
      'menata produk di tempatnya',
      'mengusap permukaan produk',
    ],
    actions_by_category: {
      fashion: ['melipat pakaian dengan rapi', 'memakai aksesori di tangan', 'menata pakaian di gantungan', 'merapikan kerah atau lipatan'],
      skincare_beauty: ['mengoles produk ke punggung tangan', 'menepuk ringan dengan ujung jari', 'memompa produk ke telapak tangan', 'menunjukkan tekstur di jari'],
      makanan_minuman: ['menyendok dan menata di piring', 'menuang ke gelas', 'membuka kemasan makanan', 'mengaduk perlahan'],
      home_living: ['menuang air ke gelas', 'membuka dan menutup tutup wadah', 'menata barang di rak', 'melipat kain atau lap'],
      gadget_elektronik: ['membuka dan menata perangkat', 'menekan tombol dengan jari', 'memasang aksesori ke perangkat', 'menggeser layar dengan ibu jari'],
      ibu_bayi: ['menata perlengkapan bayi di meja', 'membuka tutup botol atau wadah', 'melipat pakaian bayi', 'menyusun isi tas perlengkapan'],
      kesehatan: ['membuka kemasan dengan hati-hati', 'menata produk di meja bersih', 'menunjukkan cara pegang yang benar', 'meletakkan produk kembali ke kotaknya'],
      lainnya: ['memegang dan memutar produk', 'membuka bagian produk yang bisa dibuka', 'menunjukkan detail dari dekat', 'menata produk di permukaan bersih'],
    },
    forbidden_actions: [
      'wajah atau badan terlihat',
      'tangan ketiga muncul',
      'produk berubah bentuk atau warna',
      'aksi yang tidak mungkin dilakukan satu pasang tangan',
      'menunjukkan produk lain atau merek lain',
    ],
    hook_types: ['situasi_relatable', 'pengakuan_nyesel', 'rahasia_kecil', 'pertanyaan_penasaran'],
    hook_examples: {
      situasi_relatable: ['Rutinitas pagi yang berantakan itu sering mulai dari hal kecil.'],
      pengakuan_nyesel: ['Nyesel baru tahu cara pakai sesederhana ini dari dulu.'],
      rahasia_kecil: ['Bagian ini yang bikin cara pakainya terasa lebih gampang.'],
      pertanyaan_penasaran: ['Kenapa urutan pakainya ternyata nggak bisa dibalik?'],
    },
    background_tags: ['rumahan', 'terang', 'rapi', 'hangat'],
    category_rules: {
      allowed_categories: ALL_CATEGORIES,
      notes: {
        skincare_beauty: 'Tunjukkan tekstur dan rutinitas, tanpa klaim hasil kulit.',
        kesehatan: 'Cara pakai umum saja, tanpa klaim menyembuhkan atau mengobati.',
      },
    },
    emotion_range: ['empati', 'lega', 'penasaran', 'lucu'],
    staging_by_mode: { pov_hands: STAGING_POV_HANDS },
    release_flag: 'pov_pakai',
    release_order: 2,
    source_old_styles: ['Review POV'],
    proven_from_old_code: true,
  },
  storytelling: {
    key: 'storytelling',
    label: 'Storytelling masalah ke solusi',
    description: 'Cerita singkat dari masalah sehari-hari sampai keadaan membaik.',
    version: 1,
    visible_modes: ['face_product'],
    default_mode: 'face_product',
    // Mode aktivitas menyusul fase berikutnya (desain Paket 3).
    planned_modes: ['activity'],
    needs_face_photo_by_mode: { face_product: true },
    voice_by_mode: { face_product: 'dialog_langsung' },
    beats: beats(
      'Momen menemukan atau memakai produk, lalu keadaan membaik yang ditunjukkan, bukan dijanjikan. Bahasa pengalaman pribadi hanya bila user_used_product benar di truth sheet; tanpa itu situasi umum.',
      'Ekspresi berubah dari repot menjadi lega sambil menunjukkan produk.',
      'Ekspresi repot menghadapi masalah sehari-hari, produk belum ditunjukkan.',
    ),
    allowed_actions: [
      'menunjukkan ekspresi repot di awal',
      'mengambil produk dari meja',
      'memakai produk sebentar',
      'tersenyum lega sambil memegang produk',
      'menunjuk keadaan yang sudah rapi',
      'menggeleng sambil tertawa kecil',
      'memegang produk di samping wajah',
      'mengangguk puas ke kamera',
    ],
    forbidden_actions: [
      'janji hasil berjangka waktu',
      'perbandingan dengan merek lain',
      'adegan berpindah banyak tempat',
      'bahasa testimoni tanpa user_used_product',
      'menunjukkan produk lain atau merek lain',
    ],
    hook_types: ['pengakuan_nyesel', 'situasi_relatable', 'pertanyaan_penasaran', 'rahasia_kecil'],
    hook_examples: {
      pengakuan_nyesel: ['Dulu tiap pagi selalu ribet gara-gara satu hal kecil ini.'],
      situasi_relatable: ['Pernah nggak, lagi siap-siap malah ada aja yang ngerepotin?'],
      pertanyaan_penasaran: ['Kenapa hal sekecil ini bisa bikin rutinitas terasa berat?'],
      rahasia_kecil: ['Ada satu kebiasaan kecil yang diam-diam bikin ribet.'],
    },
    background_tags: ['rumahan', 'hangat', 'santai', 'ceria'],
    category_rules: {
      allowed_categories: ALL_CATEGORIES,
      notes: {
        kesehatan: 'Keadaan membaik tidak boleh dibaca sebagai hasil pengobatan.',
        skincare_beauty: 'Tanpa cerita hasil kulit berjangka waktu.',
      },
    },
    emotion_range: ['empati', 'lega', 'lucu', 'penasaran'],
    staging_by_mode: { face_product: STAGING_FACE_PRODUCT },
    release_flag: 'storytelling',
    release_order: 5,
    source_old_styles: ['Storytelling', 'Problem Solution'],
    proven_from_old_code: true,
  },
  unboxing: {
    key: 'unboxing',
    label: 'Unboxing kesan pertama',
    description: 'Buka paket dan tunjukkan isi serta kesan pertamanya.',
    version: 1,
    visible_modes: ['pov_hands', 'face_product'],
    // Default POV tangan: tanpa risiko lipsync dan tanpa foto wajah.
    default_mode: 'pov_hands',
    planned_modes: [],
    needs_face_photo_by_mode: { pov_hands: false, face_product: true },
    voice_by_mode: { pov_hands: 'voiceover', face_product: 'dialog_langsung' },
    beats: beats(
      'Membuka kemasan lalu kesan pertama pada isi dan fitur terlihat, tanpa klaim mutu yang tidak terkonfirmasi.',
      'Mengeluarkan produk dari kotak dan menunjukkan isinya satu per satu secara singkat.',
      'Paket tertutup ditunjukkan ke kamera sebelum dibuka.',
    ),
    allowed_actions: [
      'menunjukkan paket tertutup',
      'merobek segel kemasan',
      'membuka tutup kotak',
      'mengeluarkan produk dari kotak',
      'menunjukkan isi kotak satu per satu',
      'mengangkat produk ke dekat kamera',
      'memutar produk yang baru dibuka',
      'menata isi kotak di meja',
    ],
    forbidden_actions: [
      'kemasan merek lain terlihat',
      'isi kotak yang tidak ada di truth sheet',
      'alat tajam diarahkan ke kamera',
      'klaim mutu dari kesan pertama',
      'menunjukkan produk lain atau merek lain',
    ],
    hook_types: ['pertanyaan_penasaran', 'pernyataan_greget', 'tantangan', 'rahasia_kecil'],
    hook_examples: {
      pertanyaan_penasaran: ['Isi kotaknya apa aja, ya? Kita buka bareng.'],
      pernyataan_greget: ['Segelnya masih rapat, isinya bikin penasaran.'],
      tantangan: ['Bisa nggak buka paket ini tanpa alat bantu?'],
      rahasia_kecil: ['Ada satu isi tambahan yang nggak kelihatan dari kotaknya.'],
    },
    background_tags: ['terang', 'rapi', 'rumahan', 'profesional'],
    category_rules: {
      allowed_categories: ALL_CATEGORIES,
      notes: {
        makanan_minuman: 'Kesan pertama soal kemasan dan isi terlihat, bukan klaim rasa atau kesehatan.',
      },
    },
    emotion_range: ['penasaran', 'kaget', 'greget', 'lega'],
    staging_by_mode: { pov_hands: STAGING_POV_HANDS, face_product: STAGING_FACE_PRODUCT },
    release_flag: 'unboxing',
    release_order: 3,
    source_old_styles: ['Unboxing', 'Unboxing POV'],
    proven_from_old_code: true,
  },
  demo_cara_pakai: {
    key: 'demo_cara_pakai',
    label: 'Demo cara pakai',
    description: 'Tunjukkan langkah memakai produk satu sampai tiga langkah sederhana.',
    version: 1,
    visible_modes: ['pov_hands', 'product_only'],
    default_mode: 'pov_hands',
    planned_modes: [],
    needs_face_photo_by_mode: { pov_hands: false, product_only: false },
    voice_by_mode: { pov_hands: 'voiceover', product_only: 'voiceover' },
    beats: beats(
      'Langkah memakai satu sampai tiga langkah sederhana yang terlihat jelas, diakhiri keadaan akhir pemakaian yang faktual.',
      'Tiap langkah dilakukan perlahan tanpa tangan menutupi bagian kunci.',
      'Produk dan bahan langkah pertama ditata rapi di frame.',
    ),
    allowed_actions: [
      'memasang bagian produk',
      'menekan tombol produk',
      'menuang isi produk',
      'melipat atau membuka produk',
      'menunjukkan sebelum pemakaian',
      'menunjukkan sesudah pemakaian',
      'mengatur posisi produk',
      'menunjuk bagian kunci dengan jari',
    ],
    actions_by_category: {
      fashion: ['melipat pakaian langkah demi langkah', 'memasang aksesori', 'menata pakaian di gantungan', 'merapikan lipatan terakhir'],
      skincare_beauty: ['memompa produk ke telapak tangan', 'mengoles merata dengan ujung jari', 'menepuk ringan sampai meresap', 'menunjukkan tekstur dari dekat'],
      makanan_minuman: ['membuka kemasan', 'menuang ke wadah saji', 'mengaduk perlahan', 'menata sajian di piring'],
      home_living: ['membuka tutup wadah', 'menuang atau mengisi wadah', 'menutup sampai rapat', 'menata di rak atau meja'],
      gadget_elektronik: ['memasang aksesori ke perangkat', 'menekan tombol daya', 'menggeser menu di layar', 'melepas dan memasang kembali bagian'],
      ibu_bayi: ['membuka tutup wadah perlengkapan', 'menata isi tas langkah demi langkah', 'melipat pakaian bayi', 'menyusun perlengkapan di meja'],
      kesehatan: ['membuka kemasan dengan hati-hati', 'menunjukkan cara pegang yang benar', 'meletakkan produk di permukaan bersih', 'menutup kembali kemasan'],
      lainnya: ['membuka bagian produk', 'memasang kembali bagian produk', 'menunjukkan cara kerja yang terlihat', 'menata produk di akhir langkah'],
    },
    forbidden_actions: [
      'langkah yang butuh teks penjelasan di video',
      'tangan menutupi produk saat langkah kunci',
      'hasil akhir yang tidak bisa ditunjukkan kamera',
      'langkah berbahaya atau memakai alat tajam',
      'menunjukkan produk lain atau merek lain',
    ],
    hook_types: ['tantangan', 'larangan', 'angka_alasan', 'pertanyaan_penasaran'],
    hook_examples: {
      tantangan: ['Coba pasang sendiri tanpa lihat panduan, bisa?'],
      larangan: ['Jangan asal pasang, urutannya ternyata penting.'],
      angka_alasan: ['Dua langkah sederhana ini sering kelewat.'],
      pertanyaan_penasaran: ['Kenapa langkah pertamanya justru sering kelewat?'],
    },
    background_tags: ['terang', 'rapi', 'profesional', 'rumahan'],
    category_rules: {
      allowed_categories: ALL_CATEGORIES,
      notes: {
        gadget_elektronik: 'Fungsi terlihat saja, tanpa spesifikasi atau janji baterai.',
        kesehatan: 'Langkah cara pakai umum, tanpa klaim hasil pengobatan.',
      },
    },
    emotion_range: ['penasaran', 'kaget', 'lega', 'greget'],
    staging_by_mode: { pov_hands: STAGING_POV_HANDS, product_only: STAGING_PRODUCT_ONLY },
    release_flag: 'demo_cara_pakai',
    release_order: 4,
    source_old_styles: ['Product Demo', 'Produk Saja Tanpa Tangan'],
    proven_from_old_code: true,
  },
  racun_live: {
    key: 'racun_live',
    label: 'Racun affiliate ala live',
    description: 'Energi live yang cepat dan greget, tetap tanpa janji berlebihan.',
    version: 1,
    visible_modes: ['face_product'],
    default_mode: 'face_product',
    planned_modes: [],
    needs_face_photo_by_mode: { face_product: true },
    voice_by_mode: { face_product: 'dialog_langsung' },
    beats: beats(
      'Satu keunggulan terkonfirmasi disebut dengan energi live dan tempo cepat, ajakan memeriksa produk tanpa frasa kelangkaan.',
      'Produk digerakkan ringan mengikuti tempo bicara, tetap di samping wajah.',
      'Produk langsung diangkat ke kamera dengan ekspresi greget.',
    ),
    allowed_actions: [
      'mengangkat produk ke dekat kamera',
      'memutar produk dengan tempo cepat',
      'menunjuk detail produk',
      'gestur tangan energik secukupnya',
      'mengangguk mengikuti tempo bicara',
      'mendekatkan wajah sedikit ke kamera',
      'mengetuk ringan badan produk',
      'tersenyum lebar sambil menunjukkan produk',
    ],
    forbidden_actions: [
      'berteriak ke kamera',
      'gestur menunjuk kamera berlebihan',
      'sapaan pembuka ke penonton',
      'frasa kelangkaan atau stok terbatas',
      'janji harga naik atau hasil tertentu',
      'menunjukkan produk lain atau merek lain',
    ],
    hook_types: ['pernyataan_greget', 'larangan', 'rahasia_kecil', 'tantangan'],
    hook_examples: {
      pernyataan_greget: ['Lihat detailnya dari dekat, ini yang bikin beda.'],
      larangan: ['Jangan cuma lihat dari jauh, cek detailnya dulu.'],
      rahasia_kecil: ['Ada detail kecil yang jarang kelihatan di foto produk.'],
      tantangan: ['Coba tebak detail mana yang sering kelewat.'],
    },
    background_tags: ['ceria', 'terang', 'santai', 'profesional'],
    category_rules: {
      allowed_categories: ALL_CATEGORIES,
      notes: {
        kesehatan: 'Energi live tidak mengubah pagar klaim kesehatan.',
        ibu_bayi: 'Tanpa klaim keamanan atau medis tanpa bukti di truth sheet.',
      },
    },
    emotion_range: ['greget', 'fomo_ringan', 'kaget', 'penasaran'],
    staging_by_mode: { face_product: STAGING_FACE_PRODUCT },
    release_flag: 'racun_live',
    // Kartu baru turunan UGC Product, belum terbukti: rilis paling akhir
    // sesudah bukti live Fase 2 dan 3 sendiri.
    release_order: 6,
    source_old_styles: ['UGC Product'],
    proven_from_old_code: false,
  },
}

export const AFFILIATE_V2_STYLE_CARD_LIST: AffiliateV2StyleCard[] = Object.values(
  AFFILIATE_V2_STYLE_CARDS,
).sort((a, b) => a.release_order - b.release_order)

export function affiliateV2StyleCard(style: AffiliateV2Style): AffiliateV2StyleCard {
  return AFFILIATE_V2_STYLE_CARDS[style]
}

/** Aksi yang boleh dipilih perencana angle untuk gaya dan kategori ini. */
export function affiliateV2ActionsFor(style: AffiliateV2Style, category: AffiliateV2Category): string[] {
  const card = AFFILIATE_V2_STYLE_CARDS[style]
  return [...card.allowed_actions, ...(card.actions_by_category?.[category] ?? [])]
}

// ─── Bank background per kategori ────────────────────────────────────────
// Satu bank 20 background per kategori bertag suasana dan mode yang cocok;
// kartu gaya menyaringnya dengan background_tags dan mode terlihat. Syarat
// rilis blueprint: kombinasi gaya x kategori x mode yang ditawarkan wajib
// menghasilkan minimal 15 background tersaring karena background harus
// berbeda semua dalam batch 15. Kombinasi di bawah 15 tidak ditawarkan,
// aturannya tidak dilonggarkan. Background tidak boleh menampilkan merek
// lain, teks terbaca, atau orang lain yang bisa dikenali.

export const AFFILIATE_V2_BACKGROUND_BANK_VERSION = 1
export const AFFILIATE_V2_MIN_BACKGROUNDS = 15

export interface AffiliateV2Background {
  name: string
  /** Tag suasana yang disaring kartu gaya. */
  tags: string[]
  /** Mode terlihat yang cocok memakai latar ini. */
  modes: AffiliateV2VisibleMode[]
}

const MODES_MVP: AffiliateV2VisibleMode[] = ['face_product', 'pov_hands', 'product_only']
const MODES_TANPA_PRODUK_SAJA: AffiliateV2VisibleMode[] = ['face_product', 'pov_hands']

// Pola tag suasana yang berulang antarbank.
const RUMAH = ['rumahan', 'hangat', 'terang', 'rapi']
const SANTAI = ['santai', 'ceria', 'terang', 'hangat']
const KERJA = ['profesional', 'terang', 'rapi']
const LUAR = ['luar_ruang', 'ceria', 'terang', 'santai']
const HANGAT = ['rumahan', 'santai', 'hangat', 'ceria']

function bg(name: string, tags: string[], modes: AffiliateV2VisibleMode[] = MODES_MVP): AffiliateV2Background {
  return { name, tags, modes }
}

export const AFFILIATE_V2_BACKGROUND_BANKS: Record<AffiliateV2Category, AffiliateV2Background[]> = {
  fashion: [
    bg('butik terang', KERJA),
    bg('ruang ganti bersih', RUMAH, MODES_TANPA_PRODUK_SAJA),
    bg('lemari pakaian rapi', RUMAH),
    bg('studio foto fashion', KERJA),
    bg('toko pakaian modern', KERJA),
    bg('teras butik pagi', LUAR),
    bg('cermin besar butik', SANTAI),
    bg('rak pakaian warna-warni', SANTAI),
    bg('kafe sore', SANTAI),
    bg('trotoar kota siang', LUAR),
    bg('taman pagi', LUAR),
    bg('mall modern', SANTAI),
    bg('rooftop senja', LUAR),
    bg('halaman kampus', LUAR),
    bg('kota tua', LUAR),
    bg('teras rumah', HANGAT),
    bg('pasar kreatif', SANTAI),
    bg('perpustakaan kayu', HANGAT),
    bg('balkon apartemen sore', HANGAT),
    bg('ruang tamu minimalis', RUMAH),
  ],
  skincare_beauty: [
    bg('meja rias terang', RUMAH),
    bg('kamar mandi bersih', RUMAH),
    bg('wastafel marmer', RUMAH),
    bg('meja kerja dekat jendela', KERJA),
    bg('rak skincare rapi', RUMAH),
    bg('kamar tidur pastel', HANGAT),
    bg('studio terang', KERJA),
    bg('teras pagi', LUAR),
    bg('ruang ganti', RUMAH, MODES_TANPA_PRODUK_SAJA),
    bg('meja kafe', SANTAI),
    bg('balkon tanaman', LUAR),
    bg('ruang tamu minimalis', RUMAH),
    bg('cermin rias lampu', SANTAI),
    bg('meja belajar', KERJA),
    bg('sofa ruang keluarga', HANGAT),
    bg('dapur terang', RUMAH),
    bg('taman kecil', LUAR),
    bg('ruang perawatan bersih', KERJA),
    bg('teras sore', HANGAT),
    bg('meja kayu dekat jendela', SANTAI),
  ],
  makanan_minuman: [
    bg('dapur rumah terang', RUMAH),
    bg('meja makan kayu', RUMAH),
    bg('meja kafe', SANTAI),
    bg('teras pagi', LUAR),
    bg('piknik taman', LUAR),
    bg('meja kerja', KERJA),
    bg('dapur minimalis', RUMAH),
    bg('warung modern bersih', SANTAI),
    bg('balkon sore', HANGAT),
    bg('ruang keluarga', HANGAT),
    bg('meja belajar', KERJA),
    bg('dapur apartemen', RUMAH),
    bg('taman belakang', LUAR),
    bg('meja piknik pantai', LUAR),
    bg('ruang makan restoran terang', SANTAI),
    bg('dapur kayu hangat', RUMAH),
    bg('teras kafe', SANTAI),
    bg('meja dapur marmer', RUMAH),
    bg('rooftop sore', LUAR),
    bg('ruang tamu santai', HANGAT),
  ],
  home_living: [
    bg('dapur terang', RUMAH),
    bg('ruang tamu minimalis', RUMAH),
    bg('meja kerja', KERJA),
    bg('kamar tidur rapi', RUMAH),
    bg('teras rumah', HANGAT),
    bg('balkon tanaman', LUAR),
    bg('ruang makan', RUMAH),
    bg('laundry bersih', RUMAH),
    bg('meja belajar', KERJA),
    bg('ruang keluarga', HANGAT),
    bg('dapur apartemen', RUMAH),
    bg('halaman belakang', LUAR),
    bg('ruang baca', HANGAT),
    bg('meja rias', SANTAI),
    bg('garasi rapi', KERJA),
    bg('ruang tamu pastel', HANGAT),
    bg('dapur kayu', RUMAH),
    bg('teras sore', HANGAT),
    bg('taman kecil', LUAR),
    bg('meja kafe', SANTAI),
  ],
  gadget_elektronik: [
    bg('meja kerja minimalis', KERJA),
    bg('meja belajar', RUMAH),
    bg('ruang meeting', KERJA),
    bg('kafe sore', SANTAI),
    bg('interior mobil terang', SANTAI),
    bg('meja gaming rapi', SANTAI),
    bg('ruang tamu', HANGAT),
    bg('studio terang', KERJA),
    bg('perpustakaan', HANGAT),
    bg('teras rumah', HANGAT),
    bg('meja kantor dekat jendela', KERJA),
    bg('ruang keluarga', HANGAT),
    bg('balkon', LUAR),
    bg('meja kafe', SANTAI),
    bg('ruang kerja bersama', SANTAI),
    bg('kamar tidur', HANGAT),
    bg('meja dapur', RUMAH),
    bg('taman kota', LUAR),
    bg('rooftop sore', LUAR),
    bg('dapur terang', RUMAH),
  ],
  ibu_bayi: [
    bg('kamar bayi pastel', HANGAT),
    bg('ruang keluarga', HANGAT),
    bg('sofa ruang tamu', HANGAT),
    bg('meja ganti bayi bersih', RUMAH),
    bg('dapur terang', RUMAH),
    bg('teras rumah', HANGAT),
    bg('taman kecil', LUAR),
    bg('kamar tidur rapi', RUMAH),
    bg('ruang bermain anak ceria', SANTAI),
    bg('balkon tanaman', LUAR),
    bg('meja makan kayu', RUMAH),
    bg('ruang tamu minimalis', RUMAH),
    bg('teras pagi', LUAR),
    bg('rak perlengkapan bayi rapi', RUMAH),
    bg('kamar mandi bersih', RUMAH),
    bg('meja kafe', SANTAI),
    bg('halaman belakang', LUAR),
    bg('ruang baca', HANGAT),
    bg('studio terang', KERJA),
    bg('meja kerja dekat jendela', KERJA),
  ],
  kesehatan: [
    bg('meja bersih terang', RUMAH),
    bg('ruang perawatan bersih', KERJA),
    bg('ruang konsultasi bersih', KERJA),
    bg('meja kerja', KERJA),
    bg('dapur terang', RUMAH),
    bg('ruang tamu minimalis', RUMAH),
    bg('kamar tidur rapi', RUMAH),
    bg('teras pagi', LUAR),
    bg('taman kecil', LUAR),
    bg('meja belajar', RUMAH),
    bg('balkon tanaman', LUAR),
    bg('ruang keluarga', HANGAT),
    bg('meja kafe', SANTAI),
    bg('dapur minimalis', RUMAH),
    bg('ruang baca', HANGAT),
    bg('teras rumah', HANGAT),
    bg('meja kayu dekat jendela', SANTAI),
    bg('sofa ruang keluarga', HANGAT),
    bg('halaman belakang', LUAR),
    bg('studio terang', KERJA),
  ],
  lainnya: [
    bg('meja kayu terang', RUMAH),
    bg('ruang tamu minimalis', RUMAH),
    bg('meja kerja', KERJA),
    bg('teras rumah', HANGAT),
    bg('taman kota', LUAR),
    bg('meja kafe', SANTAI),
    bg('studio terang', KERJA),
    bg('dapur terang', RUMAH),
    bg('balkon sore', HANGAT),
    bg('ruang keluarga', HANGAT),
    bg('meja belajar', RUMAH),
    bg('perpustakaan kayu', HANGAT),
    bg('kafe sore', SANTAI),
    bg('halaman belakang', LUAR),
    bg('ruang baca', HANGAT),
    bg('meja dapur marmer', RUMAH),
    bg('rooftop senja', LUAR),
    bg('kamar tidur rapi', RUMAH),
    bg('teras kafe', SANTAI),
    bg('ruang kerja bersama', SANTAI),
  ],
}

/**
 * Background hasil saringan kartu gaya (tag suasana) dan mode terlihat
 * untuk satu kategori. Inilah bank yang dibaca perencana angle Paket 5.
 */
export function affiliateV2BackgroundsFor(
  style: AffiliateV2Style,
  category: AffiliateV2Category,
  mode: AffiliateV2VisibleMode,
): AffiliateV2Background[] {
  const card = AFFILIATE_V2_STYLE_CARDS[style]
  const bank = AFFILIATE_V2_BACKGROUND_BANKS[category] ?? []
  return bank.filter(
    (entry) => entry.modes.includes(mode) && entry.tags.some((tag) => card.background_tags.includes(tag)),
  )
}

/**
 * Aturan rilis: kombinasi gaya, kategori, dan mode hanya ditawarkan bila
 * mode sah untuk gaya itu, kategori diizinkan kartunya, dan background
 * tersaring mencapai minimum batch 15. Di bawah itu tidak ditawarkan.
 */
export function affiliateV2StyleOffered(
  style: AffiliateV2Style,
  category: AffiliateV2Category,
  mode: AffiliateV2VisibleMode,
): boolean {
  const card = AFFILIATE_V2_STYLE_CARDS[style]
  if (!card.visible_modes.includes(mode)) return false
  if (!card.category_rules.allowed_categories.includes(category)) return false
  return affiliateV2BackgroundsFor(style, category, mode).length >= AFFILIATE_V2_MIN_BACKGROUNDS
}
