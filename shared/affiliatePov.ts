// Gaya konten POV Affiliate Automation: unboxing/review sudut pandang orang
// pertama — hanya tangan yang terlihat, tanpa wajah/orang. Dipakai bersama
// client (src/lib/affiliateAuto.ts) dan server (affiliateBulkWorker) supaya
// prompt satuan dan bulk tidak pernah meleset.

export const GAYA_UNBOXING_POV = 'Unboxing POV'
export const GAYA_REVIEW_POV = 'Review POV'
export const GAYA_POV_AFFILIATE = [GAYA_UNBOXING_POV, GAYA_REVIEW_POV] as const

/** Apakah gaya campaign adalah POV (tangan saja, tanpa orang terlihat)? */
export function gayaPovAffiliate(style?: string | null): boolean {
  return (GAYA_POV_AFFILIATE as readonly string[]).includes(String(style || '').trim())
}

/** Gaya model berjalan (catwalk santai) sambil outfit berganti tiap varian. */
export const GAYA_PAMER_VARIAN_BERJALAN = 'Pamer Varian Model Berjalan'

export function gayaBerjalanAffiliate(style?: string | null): boolean {
  return String(style || '').trim() === GAYA_PAMER_VARIAN_BERJALAN
}

/**
 * Gaya pamer varian pegang hanger (contoh video Citra 24 Des 2026):
 * presenter yang sama bicara ke kamera sambil mengangkat pakaian tiap
 * varian di hanger kayu ke depan dada, menukar hanger per varian, lalu
 * memegang dua hanger kiri-kanan untuk membandingkan sambil CTA.
 * Outfit presenter sendiri tidak ikut berganti.
 */
export const GAYA_PAMER_VARIAN_HANGER = 'Pamer Varian Pegang Hanger'

export function gayaHangerAffiliate(style?: string | null): boolean {
  return String(style || '').trim() === GAYA_PAMER_VARIAN_HANGER
}

/**
 * Blok lip-sync PEMBUKA prompt gaya berorang — ditaruh paling awal supaya
 * mengalahkan staging apa pun sesudahnya (termasuk video_prompt dari AI
 * penulis script). Bukti live 24 Des 2026: model berjalan full-body
 * catwalk + pose senyum membuat mulut diam tertutup di semua frame,
 * narasi terdengar voiceover. Wajah harus BESAR di frame dan model
 * BERBICARA ke kamera, bukan berpose.
 */
export function stagingLipSyncAffiliate(opts?: { berjalan?: boolean; pamerVarian?: boolean; hanger?: boolean }): string {
  const inti = 'She SPEAKS directly to the camera for the WHOLE video: her mouth opens and closes clearly, articulating every syllable in natural lip-sync from the very first second until the final CTA word ends. '
    + 'Her face stays turned toward the camera and her mouth stays clearly visible and uncovered the whole time. '
    + 'STRICTLY NO silent posing: never a closed-mouth smile, never a still/frozen mouth, never looking away from the camera for more than a brief glance, never turning her back to the camera. '
    // Bukti live 24 Des 2026 (15:12 WIB): blok lip-sync yang "mengalahkan
    // staging lain" membuat lip-sync lulus TAPI outfit tidak berganti,
    // latar tetap, jalan tidak terbukti. Saat pamer varian, semua unsur
    // setara wajib — tidak ada yang boleh menenggelamkan yang lain.
    + (opts?.pamerVarian
      ? 'EQUAL PRIORITY, NOTHING CANCELS ANYTHING: lip-sync talking, '
        + (opts?.berjalan ? 'slow walking toward the camera, ' : '')
        + 'the outfit/product variant changing at every segment hard cut, and the background changing at every segment are ALL mandatory at the same time. She keeps talking with moving lips WHILE wearing each segment\'s exact variant outfit in that segment\'s different background — never sacrifice the variant outfit/background changes for the talking, and never sacrifice the talking for the outfit changes.'
      : 'This talking-to-camera lip-sync framing overrides any conflicting staging described later in this prompt.')
  return opts?.berjalan
    ? 'TALKING WALKING MODEL — LIP-SYNC FIRST: MEDIUM SHOT framed from the waist up, her face LARGE and clearly visible in the upper half of the frame. '
      + 'She walks SLOWLY toward the camera while talking, like a creator filming herself presenting outfits — NOT a distant fashion runway. '
      + inti + ' '
      + 'NEVER a full-body head-to-toe shot, never a far/wide shot where her face is small, never a runway pose or spin that hides her mouth. '
      + 'The outfit from the waist up stays large, sharp, and clearly readable while she walks and talks.'
    : 'TALKING PRESENTER — LIP-SYNC FIRST: MEDIUM SHOT framed from the waist up (or closer), her face LARGE and clearly visible in the frame. '
      + 'She presents the product beside her face/body without ever covering her mouth, like a creator filming a talking review. '
      + inti + ' '
      + 'NEVER a far full-body shot where her face is small, never silent b-roll of the product while she is off-screen, never a beauty pose instead of talking.'
}

/**
 * Aturan lip-sync PENUTUP prompt (pengulangan di akhir, paling diingat
 * model bersama SAY EXACTLY THIS). Pasangan stagingLipSyncAffiliate.
 */
export function aturanLipSyncAffiliate(opts?: { berjalan?: boolean; pamerVarian?: boolean; hanger?: boolean }): string {
  return 'LIP-SYNC IS MANDATORY: '
    + (opts?.berjalan
      ? 'in the waist-up medium shot she keeps walking slowly toward the camera, face large and facing the camera, '
      : 'in the waist-up medium shot she keeps facing the camera holding/showing the product, ')
    + 'and her mouth opens and closes clearly articulating every syllable of these lines in natural lip-sync from the first second until the CTA finishes — never a closed-mouth smile, never a still mouth while the narration plays, never turning away from the camera. '
    + (opts?.pamerVarian
      ? 'AND THE SEGMENT TIMELINE IS EQUALLY MANDATORY: at every segment hard cut her outfit/product variant AND her background visibly change to that segment\'s exact variant and setting while she keeps talking'
        + (opts?.berjalan ? ' and walking' : '')
        + ' — never one same neutral outfit or one same background for the whole video. '
      : '')
}

/**
 * Blok staging model berjalan: jalan pelan ke arah kamera medium shot
 * pinggang ke atas sambil BERBICARA (lip-sync), outfit berganti tiap
 * varian, wajah sama konsisten, suasana berganti. Bukan catwalk
 * full-body: bukti live 24 Des 2026 framing jauh + pose senyum membuat
 * mulut diam, narasi terdengar voiceover.
 */
export function stagingBerjalanAffiliate(adaVarian = true): string {
  return [
    'WALKING MODEL SHOWCASE: the same model walks SLOWLY toward the camera in a MEDIUM SHOT framed from the waist up — her face large and clearly visible, facing the camera and TALKING to the camera the whole time, with at most a brief slight shoulder angle that still keeps her face and moving mouth fully visible. '
    + 'The walking must be VISIBLE in the waist-up framing: natural slow steps with a gentle body/shoulder sway, arms swinging slightly, and the background scenery clearly moving past her as she advances — never standing still talking in one spot. '
    + 'Her face, hairstyle, and identity stay EXACTLY the same in every segment'
    + (adaVarian
      ? '; only the outfit/product variant and the setting change. '
        + 'Follow the MANDATORY SEGMENT TIMELINE below exactly: each variant gets its own timed walking-and-talking segment, then a clean hard cut to the next segment where BOTH the outfit and the setting/background visibly change. Walking, lip-sync talking, outfit change, and background change are all equally mandatory — none may be dropped. '
      : '; she wears the same outfit for the whole walk in one consistent setting. ')
    + 'The outfit/product stays large, sharp, and clearly readable while she walks; the camera tracks backward smoothly keeping the waist-up framing — never a distant full-body runway shot, never a spin/turn that hides her face or mouth, never a closed-mouth smile pose.',
  ].join('\n')
}

/**
 * Blok staging POV untuk prompt video (bahasa Inggris, seperti prompt lain).
 * Kamera orang pertama melihat ke bawah; hanya tangan + lengan bawah yang
 * masuk frame; produk fokus utama. Aksi menyesuaikan unboxing vs review.
 */
// 12 latar POV berbeda: generate 10 video berurutan (seed = id varian
// berurutan) tidak ada background yang berulang.
const LATAR_POV_AFFILIATE = [
  'a clean bright tabletop', 'a warm wooden tabletop in morning window light',
  'a soft pastel-blue tabletop', 'a fresh green plant-filled corner table',
  'an elegant dark tabletop with warm spotlight', 'a sunny cafe table',
  'a calm beige linen surface', 'a modern grey concrete surface',
  'a blush-pink studio table with soft shadows', 'a mint-green tiled cafe table',
  'a terracotta clay surface in golden-hour light', 'a navy-blue backdrop with rim light',
]

export function stagingPovAffiliate(style?: string | null, latarSeed?: number): string {
  const latarPov = LATAR_POV_AFFILIATE[Math.abs(Math.floor(latarSeed || 0)) % LATAR_POV_AFFILIATE.length]
  const review = String(style || '').trim() === GAYA_REVIEW_POV
  // Revisi 25 Des 2026 (hasil POV user): frame pertama menampilkan
  // grid/poster referensi dan kamera statis top-down monoton. Pola
  // baru: frame pertama langsung adegan nyata tangan+produk, kamera
  // dinamis multi-angle dengan potongan shot tiap 2-3 detik.
  const urutan = review
    ? 'SHOT SEQUENCE (cut every 2-3 seconds, new angle and distance each shot): '
      + '(1) 45-degree side angle, camera dollies in as both hands slide the product into frame and lift it toward the lens; '
      + '(2) top-down flat lay, hands unfold/open the product fully and smooth it out; '
      + '(3) low side close-up, camera arcs slowly left-to-right while one hand rotates the product showing its side profile and thickness; '
      + '(4) macro push-in on the key detail (texture, stitching, buttons, pocket, cuff or label area) as a fingertip traces and taps it, then pinches and gently stretches the material; '
      + '(5) three-quarter angle from the opposite side, hands flip the product over and demonstrate its use; '
      + '(6) final hero shot, camera pulls back and tilts slightly as both hands present the product centered and give it a light tap. '
    : 'SHOT SEQUENCE (cut every 2-3 seconds, new angle and distance each shot): '
      + '(1) 45-degree side angle, camera dollies in as both hands place the sealed package into frame and tap it; '
      + '(2) top-down flat lay, hands peel the seal and open the package step by step; '
      + '(3) low side close-up, camera arcs slowly while the hands lift the product out for the first reveal toward the lens; '
      + '(4) macro push-in on the key detail (texture, stitching, buttons, pocket, cuff or label area) as a fingertip traces it and pinches the material; '
      + '(5) three-quarter angle from the opposite side, hands rotate and flip the product showing every side; '
      + '(6) final hero shot, camera pulls back as both hands present the product centered beside its opened packaging. '
  return [
    'VISUAL LOCK — HANDS AND PRODUCT ONLY: every frame contains ONLY a tabletop surface, two hands, and the product. There is NO person in this video: no face, no head, no body, no presenter, no model wearing the product. The garment lies flat on the table or is held up by the hands with empty sleeves — it is never worn by anyone. The camera is the hands owner\'s own eyes looking down. '    + 'FIRST FRAME RULE: the video opens directly on the real scene — hands and the real product on the surface, already moving. '
    + 'STRICTLY NEVER show the reference image itself: no grid, panel, storyboard, poster, banner, collage, split-screen, infographic, icons, or headline text at the start or anywhere in the video. '
    + 'Reference images are ONLY for the product shape and color; never reproduce their layout, background, text, or graphics.\n'
    + `POV SHOT (first-person view): the camera is the creator's own eyes looking at ${latarPov} where the product sits. `
    + 'ONLY the creator\'s two hands (and forearms if needed) enter the frame, with natural relaxed hand movements. '
    + urutan
    + 'Camera work is dynamic and alive the whole time: smooth handheld micro-movement, dolly-in, arc/orbit, pan, tilt, macro push-in and pull-back — NEVER one static top-down shot for the whole video, never a frozen product on a table. The hands are visible holding or touching the product in EVERY shot; the product never floats by itself, never sits on a display podium, and there is never a shopping-cart icon, price tag, headline, or advertising poster layout. '
    + 'The product is the main focus and stays large, sharp, and clearly readable in the center of the frame the whole time. '
    + 'Bright clean lighting typical of affiliate product videos, tidy uncluttered background.',
    'STRICTLY NO person visible: no face, no head, no body, no torso, no legs, no other people, and no mirror or reflective surface showing a face. '
    + 'Nobody looks at or talks to the camera — the hands and the product are the only subjects. The Indonesian voiceover in the VOICEOVER LOCK above is generated by you directly in this video\'s audio track, starting at second 0 — a music-only or silent audio track is a failure. '
    + 'The video itself is ONE full-screen scene at a time from the first frame: strictly NO grid, panel, storyboard, collage, or split-screen layout visible in the video (any reference grid/panels are only a reference, never shown).',
  ].join('\n')
}

/** Maks varian produk per campaign (warna/tipe) — cukup terbaca dalam 15 dtk. */
export const MAKS_VARIAN_PRODUK_AFFILIATE = 8

/**
 * Rapikan daftar varian produk dari input apa pun (array baris UI, teks
 * per-baris/koma dari DB/API): trim, buang kosong, dedupe (case-insensitive),
 * tiap varian maks 60 karakter, total maks MAKS_VARIAN_PRODUK_AFFILIATE.
 * Kosong = tidak ada menu varian (perilaku lama).
 */
export function parseVarianProdukAffiliate(input?: string | string[] | null): string[] {
  const mentah = Array.isArray(input) ? input : String(input || '').split(/[\n,;]+/)
  const hasil: string[] = []
  const terlihat = new Set<string>()
  for (const item of mentah) {
    const nama = String(item || '').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!nama || terlihat.has(nama.toLowerCase())) continue
    terlihat.add(nama.toLowerCase())
    hasil.push(nama)
    if (hasil.length >= MAKS_VARIAN_PRODUK_AFFILIATE) break
  }
  return hasil
}

/** Maks foto produk referensi per produk (di luar foto karakter): foto
 *  ke-1..3 mengikuti urutan varian warna/tipe untuk gaya pamer varian dan
 *  POV. Karakter + 3 foto produk = 4 media, masih di bawah batas
 *  Ingredients to Video (5 gambar). */
export const MAKS_FOTO_PRODUK_AFFILIATE = 3

/**
 * Rapikan daftar URL foto produk dari input apa pun (array dari UI/API,
 * string JSON array dari kolom DB, atau satu URL tunggal lama): trim,
 * buang kosong, dedupe persis, total maks MAKS_FOTO_PRODUK_AFFILIATE.
 * Validasi skema URL (https) adalah tugas route; helper ini hanya
 * menormalisasi bentuknya supaya jalur klien & worker selalu membaca
 * daftar yang sama.
 */
export function parseFotoProdukAffiliate(input?: string | string[] | null): string[] {
  let mentah: unknown[] = []
  if (Array.isArray(input)) {
    mentah = input
  } else if (typeof input === 'string' && input.trim()) {
    const teks = input.trim()
    let jsonValid = false
    if (teks.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(teks)
        if (Array.isArray(parsed)) { mentah = parsed; jsonValid = true }
      } catch { /* bukan JSON valid — diperlakukan sebagai satu URL di bawah */ }
    }
    // String JSON array kosong ('[]' dari produk tanpa foto) adalah daftar
    // kosong yang sah — jangan diperlakukan sebagai URL harfiah.
    if (!jsonValid && !mentah.length) mentah = [teks]
  }
  const hasil: string[] = []
  const terlihat = new Set<string>()
  for (const item of mentah) {
    const url = String(item || '').trim()
    if (!url || terlihat.has(url)) continue
    terlihat.add(url)
    hasil.push(url)
    if (hasil.length >= MAKS_FOTO_PRODUK_AFFILIATE) break
  }
  return hasil
}

/**
 * Tempo ucapan affiliate NYATA Omni terukur dari bukti live 25 Des 2026
 * (bahan storyboard Rivilla navy/maroon/mint): script 15 kata total
 * memberi ruang improvisasi — Omni mengucapkan ±30 kata (Berjalan) dan
 * ±33 kata (Hanger) dalam 15 dtk, mulai sapaan generik "Halo...",
 * hook tidak terucap, CTA script hilang, selesai mepet akhir. Jadi
 * tempo bicara natural Omni ±2 kata/detik, BUKAN 1,3 (asumsi lama
 * membuat script terlalu pendek dan model mengisi sendiri).
 * Target mengisi durasi mendekati tempo terukur dengan ruang napas:
 * tempo efektif 1,8 kata/detik (termasuk jeda antar fase), deadline
 * durasi-1,0 detik. Target = deadline x 1,8 dibulatkan:
 * 5 dtk -> 7, 10 dtk -> 16, 15 dtk -> 25 kata script+CTA
 * (25 kata / 1,8 = 13,9 dtk, selesai sebelum deadline 14,0, sisa
 * 1,0 dtk napas; di bawah 30-33 kata aktual yang mepet akhir).
 */
export const KATA_PER_DETIK_NARASI_AFFILIATE = 1.8

export function deadlineUcapanAffiliate(durasiDetik?: number): number {
  const d = Number(durasiDetik)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  return Math.round(Math.max(1, durasi - 1.0) * 10) / 10
}

export interface TargetKataNarasiAffiliate {
  min: number
  target: number
  maks: number
}

export function targetKataNarasiAffiliate(durasiDetik: number): TargetKataNarasiAffiliate {
  const d = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  const peta: Record<number, TargetKataNarasiAffiliate> = {
    5: { min: 6, target: 7, maks: 8 },
    // maks = target untuk 10/15 dtk (audit final 26 Des 2026): 27 kata
    // @1,8 kata/dtk = 15,0 dtk persis, CTA rawan terpotong/anomali ekor.
    // 25 kata selesai 13,9 dtk, sebelum deadline 14,0 dengan ruang napas.
    10: { min: 14, target: 16, maks: 16 },
    15: { min: 23, target: 25, maks: 25 },
  }
  return peta[d]
}

/** Jatah kata hook penasaran per durasi (skala target): 15 dtk = 5-7 kata. */
export function jatahKataHookAffiliate(durasiDetik: number): { min: number; maks: number } {
  const d = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  return d === 5 ? { min: 3, maks: 4 } : d === 10 ? { min: 4, maks: 6 } : { min: 5, maks: 7 }
}

/** Jatah kata CTA (termasuk harga) per durasi. */
export function jatahKataCtaAffiliate(durasiDetik: number): number {
  const d = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  return d === 5 ? 3 : d === 10 ? 4 : 5
}

export function hitungKataAffiliate(teks: string): number {
  return String(teks || '').trim().split(/\s+/).filter(Boolean).length
}

export interface VarianEfektifAffiliate {
  /** Varian yang benar-benar tampil + disebut: pertama, tengah berurutan, terakhir. */
  efektif: string[]
  /** Varian yang tidak tampil di video ini (wajib diungkap jujur di script). */
  terlewat: string[]
  /** Peringatan jujur bila ada varian terlewat / anggaran mustahil, else null. */
  peringatan: string | null
}

/**
 * Batasi varian efektif per durasi secara jujur. Anggaran script =
 * target kata dikurangi kata CTA; kebutuhan minimal per varian tampil =
 * hook (jatah maks, memuat nama varian pertama) + kalimat pengungkap
 * "Baru k/n tampil." bila terpotong + "Lalu {varian}." tiap varian tengah
 * + "Terakhir {varian terakhir}." Varian terakhir SELALU ikut (payoff
 * hook), varian tengah diambil berurutan sampai anggaran habis. Minimal
 * 2 varian tampil walau anggaran mustahil (mis. 5 dtk + CTA panjang) —
 * kelebihannya dilaporkan lewat peringatan, bukan dengan membuang nama
 * varian diam-diam.
 */
export function varianEfektifAffiliate(
  varianInput?: string | string[] | null,
  durasiDetik = 15,
  kataCta?: number,
): VarianEfektifAffiliate {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return { efektif: varian, terlewat: [], peringatan: null }
  const { target } = targetKataNarasiAffiliate(durasiDetik)
  const jatahScript = target - (kataCta ?? jatahKataCtaAffiliate(durasiDetik))
  const kebutuhan = (k: number) => {
    const tengah = varian.slice(1, k - 1)
    return jatahKataHookAffiliate(durasiDetik).maks
      + (k < varian.length ? 3 : 0)
      + tengah.reduce((a, v) => a + 1 + hitungKataAffiliate(v), 0)
      + 1 + hitungKataAffiliate(varian[varian.length - 1])
  }
  let k = 2
  for (let calon = varian.length; calon >= 2; calon--) {
    if (kebutuhan(calon) <= jatahScript) { k = calon; break }
  }
  const efektif = k >= varian.length
    ? varian
    : [varian[0], ...varian.slice(1, k - 1), varian[varian.length - 1]]
  const terlewat = varian.filter((v) => !efektif.includes(v))
  const peringatan = terlewat.length
    ? `Hanya ${efektif.length} dari ${varian.length} varian tampil di video ${[5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15} detik ini (${efektif.join(', ')}); sisanya (${terlewat.join(', ')}) tidak ditampilkan — script wajib mengungkapkannya, jangan menjanjikan semua varian.`
    : kebutuhan(2) > jatahScript
      ? `Anggaran kata terlalu sempit untuk hook + 2 varian + CTA pada durasi ini; nama varian dan CTA tetap dipertahankan utuh sehingga total kata bisa melebihi target.`
      : null
  return { efektif, terlewat, peringatan }
}

/** Buang tanda kutip dari teks bebas agar tidak bisa menyisipkan dialog. */
export function bersihkanKutipanAffiliate(teks?: string | null): string {
  return String(teks || '')
    .replace(/"[^"]*"/g, ' ')
    .replace(/[\u201c\u201d][^\u201c\u201d]*[\u201c\u201d]/g, ' ')
    .replace(/["\u201c\u201d]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Nama pola hook bank affiliate — dipakai panduan script + penetapan
 * pola per nomor varian di halaman supaya 5-10 varian tidak membuka
 * dengan pola/kata pertama yang sama (keluhan Citra 25 Des 2026:
 * generate 5-10 varian hook-nya basi dan kebanyakan sama; bank lama
 * hanya 3 pola + seed acak sehingga tabrakan pola sangat sering).
 */
export const POLA_HOOK_AFFILIATE = [
  'stop dulu', 'salah pilih', 'bukan paling dicari', 'jangan buru-buru',
  'rahasia terakhir', 'simpan kejutan', 'perbandingan kaget', 'tahan dulu',
  'paling beda', 'kenapa bukan', 'baru mulai', 'jangan kedip',
  'eits jangan dipilih', 'penasaran baru awal', 'awas nyesel', 'kaget di akhir',
  'belum selesai saingan', 'pilihanmu belum tentu', 'ragu tunggu pasangan', 'satu lagi sesudah',
  'masih ada kejutan', 'pilih belakangan', 'yang terakhir beda', 'coba tebak sesudah',
] as const

/**
 * Hook penasaran affiliate: bank 24 pola berbeda (larangan, angka,
 * pertanyaan, kesalahan umum, rahasia varian terakhir, payoff,
 * perbandingan, jangan checkout, paling beda, kenapa bukan, baru
 * permulaan, simpan penasaran), selalu menyebut varian pertama dan
 * menjanjikan payoff varian terakhir (dibayar di fase terakhir).
 * Kata pertama tiap pola berbeda; seed = nomor urut varian campaign
 * (deterministik, bukan acak) sehingga 10 varian berurutan mendapat
 * 10 pola + 10 kata pembuka berbeda. Jatah kata mengikuti durasi
 * (5-6 @15 dtk, 4-5 @10 dtk, 3-4 @5 dtk untuk nama varian 2 kata).
 */
export function hookPenasaranAffiliate(opts: {
  varian?: string[]
  durasiDetik?: number
  seed?: number
  /** Total varian campaign bila yang tampil hanya sebagian (pengungkapan jujur). */
  totalVarian?: number
  namaProduk?: string
  harga?: string
}): string {
  const varian = parseVarianProdukAffiliate(opts.varian)
  const d = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const total = Math.max(varian.length, opts.totalVarian || 0)
  const terpotong = total > varian.length && varian.length >= 2
  const v1 = varian[0]
  const produk = bersihkanKutipanAffiliate(opts.namaProduk).split(/\s+/).slice(0, 3).join(' ')
  const subjek = v1 || produk || 'yang ini'
  const angka = total >= 2 ? total : Math.max(2, varian.length)
  // Standar hook Citra 25 Des 2026 07:06 WIB: ini affiliate JUALAN,
  // bukan hiburan — kalimat tajam deg-degan bikin penasaran: taruhan/
  // kehilangan (salah pilih nyesel), larangan checkout, rahasia varian
  // terakhir, perbandingan mengejutkan TANPA overclaim palsu (tidak
  // mengklaim laris/terbaik/diskon yang tidak ada di data), spesifik
  // nama varian pertama, payoff varian terakhir dibayar di fase akhir.
  const pola: string[] = d === 15
    ? [
        `Stop dulu, ${subjek} bukan yang terakhir!`,
        `Salah pilih ${subjek}, nyesel belakangan!`,
        `Bukan ${subjek} yang paling dicari!`,
        `Jangan buru-buru, ${subjek} baru mulai!`,
        `Rahasia warna terakhir, mulai ${subjek} dulu!`,
        `Kelihatan biasa, ${subjek} simpan kejutan terakhir!`,
        `Bandingkan ${subjek}, yang terakhir bikin kaget!`,
        `Tahan dulu, ${subjek} belum selesai!`,
        `Nomor terakhir paling beda, ini ${subjek}!`,
        `Kenapa ${subjek} bukan pilihan saya?`,
        `Tunggu, ${subjek} baru mulai, akhir beda!`,
        `Lihat ${subjek}, jangan kedip di terakhir!`,
        `Eits, ${subjek} jangan dipilih dulu!`,
        `Penasaran? ${subjek} baru mulai saja!`,
        `Awas nyesel, ${subjek} belum selesai!`,
        `Kaget di akhir, ${subjek} duluan!`,
        `Belum selesai, ${subjek} masih ada saingan!`,
        `Pilihanmu belum tentu ${subjek} ini!`,
        `Ragu? ${subjek} tunggu pasangan terakhir!`,
        `Satu lagi sesudah ${subjek}, jangan pergi!`,
        `Masih ada kejutan sesudah ${subjek} ini!`,
        `Pilih belakangan, ${subjek} lihat dulu!`,
        `Yang terakhir beda, ${subjek} awalnya!`,
        `Coba tebak sesudah ${subjek} apa?`,
      ]
    : d === 10
      ? [
          `Stop dulu, lihat ${subjek} dulu!`,
          `Salah pilih ${subjek}, nyesel belakangan!`,
          `Bukan ${subjek} yang paling dicari!`,
          `Jangan buru-buru pilih ${subjek}!`,
          `Rahasia terakhir, mulai ${subjek}!`,
          `${subjek} simpan kejutan terakhir!`,
          `Bandingkan ${subjek}, nanti kaget!`,
          `Tahan dulu, ${subjek} belum selesai!`,
          `Paling beda terakhir, ini ${subjek}!`,
          `Kenapa bukan ${subjek} terakhir?`,
          `Tunggu, ${subjek} baru mulai!`,
          `Lihat ${subjek}, jangan kedip!`,
          `Eits, ${subjek} jangan dipilih dulu!`,
          `Penasaran? ${subjek} baru awalnya!`,
          `Awas nyesel, bukan ${subjek} yang akhir!`,
          `Nanti kaget, ${subjek} duluan!`,
          `Belum selesai, ${subjek} ada saingan!`,
          `Pilihanmu belum tentu ${subjek}!`,
          `Ragu? Tunggu pasangan ${subjek}!`,
          `Satu lagi sesudah ${subjek}!`,
          `Masih ada kejutan sesudah ${subjek}!`,
          `Pilih belakangan, lihat ${subjek}!`,
          `Yang terakhir beda dari ${subjek}!`,
          `Coba tebak sesudah ${subjek}?`,
        ]
      : [
          `Stop dulu: ${subjek}!`,
          `Salah pilih ${subjek}, nyesel!`,
          `Bukan ${subjek} paling dicari!`,
          `Jangan buru-buru: ${subjek}!`,
          `Rahasia terakhir: ${subjek}!`,
          `${subjek} simpan kejutan!`,
          `Bandingkan ${subjek} nanti!`,
          `Tahan dulu: ${subjek}!`,
          `Bukan ${subjek} pemenang!`,
          `Kenapa ${subjek} dulu?`,
          `Tunggu, ${subjek} mulai dulu!`,
          `Lihat ${subjek}, jangan kedip!`,
          `Eits, jangan ${subjek} dulu!`,
          `Penasaran? ${subjek} awalnya!`,
          `Awas nyesel pilih ${subjek}!`,
          `Nanti kaget, ${subjek}!`,
          `Belum selesai: ${subjek}!`,
          `Pilihanmu belum tentu ${subjek}!`,
          `Ragu? Pasangan ${subjek} dulu!`,
          `Satu lagi sesudah ${subjek}!`,
          `Masih ada sesudah ${subjek}!`,
          `Pilih belakangan: ${subjek}!`,
          `Yang terakhir beda: ${subjek}!`,
          `Coba tebak sesudah ${subjek}?`,
        ]
  const seed = Math.abs(Math.floor(opts.seed || 0)) % pola.length
  let hook = pola[seed]
  // Nama varian panjang bisa menembus jatah: pakai pola terpendek yang
  // tetap memuat nama varian pertama + payoff terakhir, tetap beda
  // kata pembuka per seed sebisa mungkin.
  const maks = jatahKataHookAffiliate(d).maks
  if (hitungKataAffiliate(hook) > maks + 1 && v1) {
    const pendek = [
      `Stop dulu: ${v1}!`, `Salah pilih ${v1}, nyesel!`, `Bukan ${v1} paling dicari!`,
      `Jangan buru-buru: ${v1}!`, `Rahasia terakhir: ${v1}!`, `${v1} simpan kejutan!`,
      `Bandingkan ${v1} nanti!`, `Tahan dulu: ${v1}!`, `Bukan ${v1} pemenang!`,
      `Kenapa ${v1} dulu?`, `Tunggu, ${v1} mulai dulu!`, `Lihat ${v1}, jangan kedip!`,
      `Eits, jangan ${v1} dulu!`, `Penasaran? ${v1} awalnya!`, `Awas nyesel pilih ${v1}!`,
      `Nanti kaget, ${v1}!`, `Belum selesai: ${v1}!`, `Pilihanmu belum tentu ${v1}!`,
      `Ragu? Pasangan ${v1} dulu!`, `Satu lagi sesudah ${v1}!`, `Masih ada sesudah ${v1}!`,
      `Pilih belakangan: ${v1}!`, `Yang terakhir beda: ${v1}!`, `Coba tebak sesudah ${v1}?`,
    ]
    hook = pendek[seed]
  }
  if (terpotong && !hook.includes(`${varian.length}/${total}`)) {
    // Pengungkapan jujur tetap di dialog (dialogVarianAffiliate /
    // sanitasi menambahkan "Baru k/n tampil."); hook tidak dipaksa
    // memuat angka k/n supaya pola tetap beragam.
  }
  return hook
}

/**
 * Apakah dua hook mirip/basi satu sama lain? Token nama varian/produk
 * dan angka dibuang dulu (semua hook campaign yang sama pasti menyebut
 * varian yang sama — itu bukan kemiripan pola), lalu kemiripan kata
 * pembuka + Jaccard sisa kata dinilai. Hook dari bank 24 pola lolos
 * berpasangan; parafrase pola sama ("Jangan pilih X sebelum lihat
 * terakhirnya" vs "Jangan pilih X dulu sebelum lihat yang terakhir")
 * tertangkap.
 */
export function hookMiripAffiliate(a: string, b: string, varianInput?: string | string[] | null): boolean {
  const buang = new Set(parseVarianProdukAffiliate(varianInput)
    .flatMap((v) => v.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)))
  const token = (teks: string) => String(teks || '').toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean)
    .filter((k) => !buang.has(k) && !/^\d+$/.test(k))
  const ta = token(a)
  const tb = token(b)
  if (!ta.length || !tb.length) return false
  if (ta.join(' ') === tb.join(' ')) return true
  const setA = new Set(ta)
  const setB = new Set(tb)
  const irisan = [...setA].filter((k) => setB.has(k)).length
  const jaccard = irisan / new Set([...setA, ...setB]).size
  if (jaccard >= 0.5) return true
  // Kata pembuka sama + kata kedua sama = pola sama walau ekor beda.
  return ta[0] === tb[0] && ta.length > 1 && tb.length > 1 && ta[1] === tb[1]
}

/**
 * Apakah hook generik (bisa ditempel ke produk apa saja, tanpa detail
 * spesifik varian/angka/harga/produk)? Hook generik wajib diganti hook
 * penasaran, bukan diteruskan ke video.
 */
export function hookGenerikAffiliate(hook: string, varianInput?: string | string[] | null, namaProduk?: string): boolean {
  const h = String(hook || '').replace(/\s+/g, ' ').trim()
  if (!h) return true
  const rendah = h.toLowerCase()
  // Sapaan generik di awal = hook gagal (bukti live 25 Des 2026: Omni
  // membuka "Halo, kenalkan..." / "Halo semuanya, selamat datang
  // kembali..." dan hook tidak terucap) — wajib diganti hook bank.
  if (/^(halo|hai|hei|assalamualaikum|selamat (datang|pagi|siang|sore|malam)|kenalkan|perkenalkan)\b/.test(rendah)) return true
  // Hook angka polos "3 varian: Kemeja Navy!" terlalu biasa untuk
  // jualan (bukti live Rivilla) — wajib diganti hook tajam bank.
  if (/^\d+\s+varian\b/.test(rendah)) return true
  const varian = parseVarianProdukAffiliate(varianInput)
  const spesifik = varian.some((v) => rendah.includes(v.toLowerCase()))
    || /\d/.test(h)
    || /\brp\b|ribu|harga/.test(rendah)
    || (!!namaProduk && rendah.includes(String(namaProduk).toLowerCase().split(/\s+/).slice(0, 2).join(' ')))
  if (spesifik) return false
  return /^(bosan|bingung|cari|mau|sudah|pernah|siapa|kenapa|gimana|bagaimana|halo|hai|cek|lihat|ini dia|buat kamu|untuk kamu|wajib|racun|spill|stop|jangan)\b/.test(rendah)
    || /produk ini (bagus|keren|mantap|recommended)/.test(rendah)
    || /tampil beda|bingung cari|bosan dengan|sudah coba/.test(rendah)
}

/**
 * Naturalisasi dialog jualan satu napas. Audit stokastik 25 Des 2026:
 * hook Rahasia/Jangan pernah terucap persis saat dialog mengalir,
 * tetapi kalimat katalog kaku terpisah ("Setelah itu ada X.", "Lalu
 * lihat X.", "Simpel dipakai untuk aktivitas harian.", daftar
 * "Ada X, Y, dan Z.") memicu Omni kembali ke iklan generik/Halo.
 * Kalimat kaku dibangun ulang jadi percakapan: hook tetap kata
 * pertama, varian tengah/last disebut dengan penghubung lisan
 * (terus/nah) + klausa manfaat menempel, bukan katalog.
 */
// Kata sederhana yang gampang diucapkan Omni apa adanya — hindari
// kata sulit/singkatan ("nggak monoton", "dipadukan") yang rawan
// berubah jadi bunyi anomali di mulut model (audit live 25 Des 2026).
const KLAUSA_NATURAL_AFFILIATE = [
  'enak dipakai tiap hari',
  'gampang cocok sama gaya kamu',
  'kelihatan rapi dan bersih',
  'cocok buat santai',
  'nyaman dipakai lama',
  'warna enak dilihat',
]
export function naturalisasiDialogAffiliate(
  script: string,
  varianInput?: string | string[] | null,
  opts?: { seed?: number; totalVarian?: number },
): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  const teks = String(script || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  if (varian.length < 2 || !teks) return teks
  const kaku = /(?:^|[.!?]\s+)(?:setelah itu ada|lalu(?: lihat)?|terakhir|ada)\s+[^.!?]*[.!?]/i.test(teks)
    || /\bsimpel dipakai untuk aktivitas harian\b/i.test(teks)
    || /\bpilih yang paling pas dengan gaya kamu\b/i.test(teks)
    || /\blihat detailnya dari dekat dulu ya\b/i.test(teks)
    || /\bcocok untuk santai maupun acara rapi\b/i.test(teks)
    || /\bgampang dipadukan untuk gaya harian\b/i.test(teks)
  if (!kaku) return teks
  const kalimat = teks.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/g)?.map((x) => x.trim()).filter(Boolean) || []
  let hook = kalimat[0] || ''
  if (!varian.some((v) => hook.toLowerCase().includes(v.toLowerCase()))) {
    hook = hookPenasaranAffiliate({ varian, seed: opts?.seed, totalVarian: opts?.totalVarian })
  }
  if (!/[.!?…]$/.test(hook)) hook += '!'
  const geser = Math.abs(Math.floor(opts?.seed || 0)) % KLAUSA_NATURAL_AFFILIATE.length
  const klausa = (i: number) => KLAUSA_NATURAL_AFFILIATE[(i + geser) % KLAUSA_NATURAL_AFFILIATE.length]
  const tengah = varian.slice(1, -1).map((v, i) => i === 0 && varian.length <= 3 ? `terus ${v} ini ${klausa(i)}` : `terus ${v}`)
  const terakhir = varian[varian.length - 1]
  const penutupDua = [
    `terus nah ${terakhir} pasangannya, tinggal pilih favorit kamu`,
    `terus nah ${terakhir} bedanya, kamu tim mana`,
    `terus nah ${terakhir} terakhir, keduanya siap tampil`,
    `terus nah ${terakhir} satunya, tinggal pilih yang cocok`,
    `terus nah ${terakhir} terakhir, jangan salah pilih`,
    `terus nah ${terakhir} pasangannya, lihat beda dari dekat`,
  ]
  const penutupBanyak = [
    `nah ${terakhir} terakhir`,
    `nah ${terakhir} terakhir, tinggal pilih`,
    `nah ${terakhir} terakhir`,
    `nah ${terakhir} terakhir, kamu pilih mana`,
  ]
  const penutup = varian.length === 2
    ? penutupDua[geser % penutupDua.length]
    : penutupBanyak[geser % penutupBanyak.length]
  const total = Math.max(varian.length, opts?.totalVarian || 0)
  const jujur = total > varian.length ? `, baru sebagian tampil` : ''
  return `${hook} ${[...tengah, penutup].join(', ')}${jujur}.`
}

/**
 * TEMPLATE DIALOG TERKUNCI (audit Citra 25 Des 2026 08:36: hasil
 * berubah-ubah). Sumber variasi: (1) script AI bebas, (2) prompt
 * panjang berulang, (3) model stokastik. Yang bisa dikunci sistem
 * dikunci: dialog dibangun template deterministik per gaya/varian/
 * durasi/seed — AI hanya mengisi slot aman (caption/hashtag), bukan
 * dialog. Hook = bank 24 pola menegangkan, badan = klausa whitelist,
 * CTA = template tetap + harga data. Seed sama = dialog sama persis.
 */
export const CTA_TEMPLATE_AFFILIATE = [
  'Klik keranjang bawah sekarang juga.',
  'Cek keranjang sekarang, jangan kehabisan.',
  'Klik keranjang kuning sekarang ya.',
  'Amankan punyamu, klik keranjang sekarang.',
] as const

/**
 * Eja harga jadi kata Indonesia untuk DIUCAPKAN model: "Rp75.000"
 * dibaca Omni rawan jadi bunyi anomali di ekor CTA (audit live
 * 25 Des 2026: kata-kata seperti bahasa planet di akhir video),
 * sedangkan "tujuh puluh lima ribu" diucapkan persis. Harga yang
 * sudah berbentuk kata dikembalikan apa adanya.
 */
export function ejaHargaAffiliate(harga?: string | null): string {
  const teks = String(harga || '').trim()
  let angka = Number(teks.replace(/[^\d]/g, ''))
  if (!teks || !Number.isFinite(angka) || angka <= 0) return teks
  // "Rp75 ribu" / "75rb" / "1,5 juta": pengali kata ikut dihitung.
  if (/\b(ribu|rb)\b/i.test(teks) && angka < 1000) angka *= 1000
  else if (/\b(juta|jt)\b/i.test(teks) && angka < 1000) angka *= 1000000
  const satuan = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan']
  const eja = (n: number): string => {
    if (n < 10) return satuan[n]
    if (n < 20) return n === 10 ? 'sepuluh' : n === 11 ? 'sebelas' : `${satuan[n - 10]} belas`
    if (n < 100) return `${satuan[Math.floor(n / 10)]} puluh${n % 10 ? ` ${satuan[n % 10]}` : ''}`
    if (n < 200) return `seratus${n % 100 ? ` ${eja(n % 100)}` : ''}`
    if (n < 1000) return `${satuan[Math.floor(n / 100)]} ratus${n % 100 ? ` ${eja(n % 100)}` : ''}`
    if (n < 2000) return `seribu${n % 1000 ? ` ${eja(n % 1000)}` : ''}`
    if (n < 1000000) return `${eja(Math.floor(n / 1000))} ribu${n % 1000 ? ` ${eja(n % 1000)}` : ''}`
    if (n < 1000000000) return `${eja(Math.floor(n / 1000000))} juta${n % 1000000 ? ` ${eja(n % 1000000)}` : ''}`
    return teks
  }
  return eja(Math.floor(angka))
}

/** Klausa pengisi tidak boleh mengulang kata isi yang sudah diucapkan
 *  (hook "Jangan buru-buru..." + pengisi "jangan buru-buru memilih"
 *  = pengulangan yang terdengar anomali). */
function klausaMengulangAffiliate(teks: string, calon: string): boolean {
  const ada = new Set(teks.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean))
  return calon.toLowerCase().split(/[\s-]+/).some((k) => k.length >= 4 && ada.has(k))
}

export function templateDialogAffiliate(opts: {
  gaya?: string
  varian?: string[]
  durasiDetik?: number
  seed?: number
  harga?: string
  namaProduk?: string
}): { hook: string; script: string; cta: string } {
  const durasi = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const seed = Math.abs(Math.floor(opts.seed || 0))
  const varian = parseVarianProdukAffiliate(opts.varian)
  const harga = String(opts.harga || '').trim()
  // Harga DIUCAPKAN sebagai kata ("tujuh puluh lima ribu"), bukan
  // angka "Rp75.000" yang rawan jadi bunyi anomali di ekor CTA.
  // CTA dipadatkan supaya ejaan harga tetap muat anggaran kata.
  const hargaEja = harga ? ejaHargaAffiliate(harga) : ''
  // CTA berotasi per seed (termasuk yang memuat harga): 10-20 varian
  // tidak menutup dengan kalimat persis sama. Seed 0 mempertahankan
  // redaksi lama.
  // Ejaan harga panjang dipadatkan tanpa "saja/ya" supaya total tetap
  // <= target dan CTA selesai sebelum deadline.
  const ctaHarga = durasi === 10 || hitungKataAffiliate(hargaEja) > 4 ? [
    `Klik keranjang, ${hargaEja}!`,
    `Cek keranjang, ${hargaEja}!`,
    `Amankan di keranjang, ${hargaEja}!`,
    `Klik keranjang kuning, ${hargaEja}!`,
  ] : [
    `Klik keranjang, ${hargaEja} saja!`,
    `Cek keranjang, ${hargaEja} saja ya.`,
    `Amankan di keranjang, ${hargaEja} saja!`,
    `Klik keranjang kuning, ${hargaEja} saja.`,
  ]
  let cta = durasi === 5 || (durasi === 10 && hitungKataAffiliate(hargaEja) > 4)
    ? 'Klik keranjang!'
    : harga
      ? ctaHarga[seed % ctaHarga.length]
      : durasi === 10 ? CTA_TEMPLATE_AFFILIATE[seed % CTA_TEMPLATE_AFFILIATE.length] : CTA_TEMPLATE_AFFILIATE[seed % CTA_TEMPLATE_AFFILIATE.length]
  const kataCta = hitungKataAffiliate(cta)
  const { efektif } = varian.length >= 2
    ? varianEfektifAffiliate(varian, durasi, kataCta)
    : { efektif: varian }
  const script = efektif.length >= 2
    ? dialogVarianAffiliate(efektif, { durasiDetik: durasi, seed, totalVarian: varian.length, kataCta })
    : (() => {
        // Tanpa varian (termasuk template pengganti overclaim): total
        // kata wajib masuk [min, target] durasi — klausa pengisi aman
        // ditambah sampai min, tidak pernah melewati target.
        const hook = hookPenasaranAffiliate({ varian: efektif, durasiDetik: durasi, seed, namaProduk: opts.namaProduk })
        const { min, target } = targetKataNarasiAffiliate(durasi)
        let teks = hook
        const pengisi = [
          KLAUSA_NATURAL_AFFILIATE[seed % KLAUSA_NATURAL_AFFILIATE.length],
          'lihat detail dari dekat dulu',
          'gampang cocok sama gaya harian',
          'kelihatan rapi pas dipakai',
          'jangan buru-buru memilih ya',
          'cek dulu sampai akhir ya',
          'nah terakhir jangan lewat',
          'pelan-pelan lihat dulu ya',
          'buat harian enak banget',
          'dipakai lama tetap nyaman',
          'tampil rapi tanpa ribet',
          'dipakai santai tetap rapi',
          'lihat dekat biar makin yakin',
          'warna gampang masuk gaya',
          'pilih yang paling kamu suka',
          'enak buat jalan santai',
          'cek dulu ya',
          'buat harian ya',
          'santai saja ya',
          'rapi banget ya',
          'lihat ya',
          'enak banget ya',
          'nyaman banget ya',
          'keren banget ya',
          'cakep banget ya',
        ]
        for (let i = 0; i < pengisi.length; i++) {
          if (hitungKataAffiliate(teks) + kataCta >= min) break
          const calon = pengisi[(i + seed) % pengisi.length]
          if (teks.toLowerCase().includes(calon) || klausaMengulangAffiliate(`${teks} ${cta}`, calon)) continue
          if (hitungKataAffiliate(teks) + hitungKataAffiliate(calon) + kataCta > target) continue
          teks = teks.replace(/[.!?…]+$/, '') + `. ${calon[0].toUpperCase()}${calon.slice(1)}.`
          if (!/[.!?…]$/.test(teks)) teks += '.'
        }
        return teks
      })()
  const targetTotal = targetKataNarasiAffiliate(durasi).target
  const scriptFinal = efektif.length >= 2 && hitungKataAffiliate(script) + kataCta > targetKataNarasiAffiliate(durasi).target
    ? dialogVarianAffiliate(efektif, { durasiDetik: durasi, seed, totalVarian: varian.length, kataCta, ringkas: true })
    : script
  // Nama varian panjang + CTA berotasi panjang ("Amankan di keranjang,
  // ...") bisa menembus target walau script sudah ringkas ultra —
  // builder tidak boleh menghasilkan dialog yang ditolak validatornya
  // sendiri: padatkan CTA ke bentuk terpendek (harga tetap disebut).
  if (hitungKataAffiliate(scriptFinal) + kataCta > targetTotal) {
    const ctaPendek = harga && durasi > 5 && !(durasi === 10 && hitungKataAffiliate(hargaEja) > 4)
      ? `Klik keranjang, ${hargaEja}!`
      : 'Klik keranjang!'
    if (hitungKataAffiliate(ctaPendek) < kataCta) cta = ctaPendek
  }
  const hook = scriptFinal.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/)?.[0]?.trim() || scriptFinal
  return { hook, script: scriptFinal, cta }
}

/**
 * Validasi template sebelum generate: menolak hook/CTA/tempo salah
 * SEBELUM saldo dipotong. Mengembalikan daftar kesalahan (kosong =
 * lolos). Berlaku semua gaya: berorang lip-sync maupun POV voiceover
 * memakai dialog template yang sama, hanya sumber suaranya beda.
 */
export function validasiTemplateDialogAffiliate(opts: {
  script: string
  cta: string
  hook?: string
  gaya?: string
  varian?: string[] | string
  durasiDetik?: number
  harga?: string
  namaProduk?: string
}): string[] {
  const salah: string[] = []
  const durasi = [5, 10, 15].includes(Number(opts.durasiDetik)) ? Number(opts.durasiDetik) : 15
  const script = String(opts.script || '').replace(/\s+/g, ' ').trim()
  const cta = String(opts.cta || '').replace(/\s+/g, ' ').trim()
  const varian = parseVarianProdukAffiliate(opts.varian)
  const { efektif } = varian.length >= 2 ? varianEfektifAffiliate(varian, durasi, hitungKataAffiliate(cta) || undefined) : { efektif: varian }
  const { min, target } = targetKataNarasiAffiliate(durasi)
  const totalKata = hitungKataAffiliate(`${script} ${cta}`)
  if (!script) salah.push('script kosong')
  if (!cta) salah.push('CTA kosong')
  if (totalKata < min) salah.push(`tempo terlalu pendek: ${totalKata} kata (min ${min} untuk ${durasi} detik)`)
  // Minimum yang tidak bisa dihindari: nama varian efektif utuh +
  // penghubung terus/nah + pengungkapan sebagian + CTA apa adanya.
  // Nama varian panjang di 5 detik (mis. "Kaos hitam, terus nah Kaos
  // abu abu!" + CTA = 9 kata > maks 8) tidak bisa dipersingkat tanpa
  // membuang nama varian — builder ringkas ultra yang persis di
  // minimum ini tidak boleh ditolak validatornya sendiri.
  const kataMinimumWajib = kataMinimumWajibAffiliate(varian, durasi, cta)
  if (totalKata > targetKataNarasiAffiliate(durasi).maks && totalKata > kataMinimumWajib) salah.push(`tempo kepanjangan: ${totalKata} kata (target maks ${target} untuk ${durasi} detik, CTA bisa terpotong)`)
  const kalimatPertama = script.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/)?.[0]?.trim() || ''
  if (opts.hook && opts.hook.trim() && opts.hook.trim() !== kalimatPertama) {
    salah.push('hook tidak sama dengan kalimat pertama script')
  }
  if (/^(halo|hai|hei|selamat|kenalkan|perkenalkan)\b/i.test(script)) {
    salah.push('hook diawali sapaan, bukan hook menegangkan')
  } else if (hookGenerikAffiliate(kalimatPertama, efektif, opts.namaProduk)) {
    salah.push('hook generik/tidak menegangkan')
  }
  if (/(?:^|[.!?]\s+)(?:setelah itu ada|lalu(?: lihat)?|ada)\s/i.test(script)
    || /\bsimpel dipakai untuk aktivitas harian\b/i.test(script)) {
    salah.push('dialog katalog kaku, bukan percakapan satu napas')
  }
  if (efektif.length >= 2) {
    let posisi = -1
    for (const v of efektif) {
      const idx = script.toLowerCase().indexOf(v.toLowerCase(), posisi + 1)
      if (idx < 0) { salah.push(`varian ${v} tidak disebut berurutan`); break }
      posisi = idx
    }
    if (!/\bterus\b/i.test(script) || !/\bnah\b/i.test(script)) {
      salah.push('dialog varian wajib penghubung lisan terus/nah')
    }
  }
  // Anti kata anomali KETAT (audit Alexander 26 Des 2026 malam: lip
  // sync masih ada kata anomali walau validator lama lolos). Nama
  // varian/produk dikecualikan (data produk boleh asing/berangka,
  // mis. "Kaos Oversize 3D"); sisanya wajib kata lisan sederhana:
  // tanpa angka/simbol mentah, kata asing/formal/berbelit, kata
  // sangat panjang, gugus konsonan karangan, filler, dan pengulangan
  // kata/frasa. Script yang kena dibangun ulang template oleh
  // normalisasi — bukan diteruskan ke Omni untuk diimprovisasi.
  const ucapan = `${script} ${cta}`
  let ucapanBebas = ` ${ucapan.toLowerCase()} `
  // Penanda unik per nama: membuang nama begitu saja membuat
  // "terus <varian>, terus <varian>" terbaca pengulangan "terus terus".
  ;[...varian, String(opts.namaProduk || '')].forEach((nama, i) => {
    const n = nama.trim().toLowerCase()
    if (n) ucapanBebas = ucapanBebas.split(n).join(` produk${'abcdefghij'[i] || 'z'} `)
  })
  if (/\d|%|#|@|https?:|www\.|[_=+*\\/|<>]/.test(ucapanBebas)) {
    salah.push('ucapan mengandung angka/simbol mentah rawan anomali (eja jadi kata)')
  }
  const KATA_SULIT_ASING = /\b(checkout|pamungkasnya|pembandingnya|jagoannya|cocokkan|monoton|dipadukan|pembukanya|penutupnya|terakhirnya|nyeselnya|kagetnya|lawannya|pemanasan|juaranya|terakhirku|detailnya|milihnya|kelewatan|scrolling|swipe|tapping|link|bio|worth|must|ready|stock|limited|exclusive|eksklusif|essential|aesthetic|estetik|styling|outfit|look|vibe|recommended|recommend|trending|viral|best|seller|flash|sale|live|streaming|unboxing|review|oversize|premium|basic|casual|simple|simpel|aktivitas|merupakan|terdapat|dilakukan|menggunakan|berdasarkan|dikarenakan|sehubungan|adalah|ialah|yakni|yaitu|tersebut|berikut|selanjutnya|kemudian|sehingga|namun|tetapi|walaupun|meskipun|apabila|jikalau|bahwasanya|sesungguhnya|sebenarnya|pokoknya|intinya|ehm|emm|erm|anu)\b/i
  if (KATA_SULIT_ASING.test(ucapanBebas) || /\bsalah kunci\b/i.test(ucapanBebas)) {
    salah.push('ucapan mengandung kata sulit/asing/berbelit rawan anomali')
  }
  const tokenBebas = ucapanBebas.replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean)
  if (tokenBebas.some((k) => k.length >= 14)) {
    salah.push('ucapan mengandung kata sangat panjang rawan anomali')
  }
  if (tokenBebas.some((k) => k.length >= 3 && (!/[aiueo]/.test(k) || /[^aiueo]{4,}/.test(k.replace(/ng|ny|kh|sy/g, 'x'))))) {
    salah.push('ucapan mengandung bunyi karangan rawan anomali')
  }
  if (/(\b\w+\b)\s+\1\b/i.test(ucapanBebas)) {
    salah.push('ucapan mengulang kata yang sama berurutan')
  }
  const hitungToken = new Map<string, number>()
  for (const k of tokenBebas) hitungToken.set(k, (hitungToken.get(k) || 0) + 1)
  const STOP_ULANG = new Set(['yang', 'ini', 'itu', 'terus', 'nah', 'klik', 'cek', 'keranjang', 'sekarang', 'jangan', 'pilih', 'lihat', 'buat', 'sama', 'dari', 'dengan', 'untuk', 'kamu', 'ya', 'dulu', 'lagi', 'saja', 'juga', 'ada', 'bisa', 'enak', 'terakhir'])
  if ([...hitungToken].some(([k, n]) => n >= 3 && k.length >= 4 && !STOP_ULANG.has(k))) {
    salah.push('ucapan mengulang kata isi tiga kali')
  }
  const bigram = new Set<string>()
  let frasaUlang = false
  for (let i = 0; i + 1 < tokenBebas.length; i++) {
    const b = `${tokenBebas[i]} ${tokenBebas[i + 1]}`
    if (bigram.has(b)) { frasaUlang = true; break }
    bigram.add(b)
  }
  if (frasaUlang) salah.push('ucapan mengulang frasa yang sama')
  if (cta && !/^(klik|cek|amankan)\b[^.!?]*keranjang/i.test(cta)) {
    salah.push('CTA bukan template klik keranjang')
  }
  const harga = String(opts.harga || '').trim()
  // Harga sah disebut sebagai angka ATAU ejaan katanya (yang diucapkan
  // model adalah ejaan); video 5 detik tidak memuat harga karena
  // ejaannya saja menelan anggaran kata.
  if (harga && cta && durasi > 5 && !(durasi === 10 && hitungKataAffiliate(ejaHargaAffiliate(harga)) > 4)
    && !cta.replace(/\D/g, '').includes(harga.replace(/\D/g, ''))
    && !cta.toLowerCase().includes(ejaHargaAffiliate(harga).toLowerCase())) {
    salah.push('CTA tidak memuat harga data produk')
  }
  return salah
}

/**
 * Minimum kata script+CTA yang tidak bisa dihindari campaign bervarian:
 * nama varian efektif utuh + penghubung terus/nah + pengungkapan
 * sebagian + CTA apa adanya. Dipakai validator template DAN cek
 * narasi kepanjangan client/server supaya keduanya selaras dengan
 * builder ringkas ultra (nama varian panjang di 5 detik tidak bisa
 * dipersingkat tanpa membuang nama varian).
 */
export function kataMinimumWajibAffiliate(
  varianInput?: string[] | string | null,
  durasiDetik?: number,
  cta?: string,
): number {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return 0
  const durasi = [5, 10, 15].includes(Number(durasiDetik)) ? Number(durasiDetik) : 15
  const { efektif } = varianEfektifAffiliate(varian, durasi, hitungKataAffiliate(cta || '') || undefined)
  return efektif.reduce((a, v) => a + hitungKataAffiliate(v), 0)
    + efektif.length
    + (varian.length > efektif.length ? 3 : 0)
    + hitungKataAffiliate(cta || '')
}

export interface HasilNormalisasiTemplateAffiliate {
  hook: string
  script: string
  cta: string
  /** True bila script lama dibangun ulang template (wajib disimpan). */
  dinormalisasi: boolean
  /** Kesalahan script lama sebelum normalisasi. */
  salahAwal: string[]
  /** Kesalahan sesudah normalisasi (kosong = siap generate). */
  salahAkhir: string[]
}

/**
 * Normalisasi script lama sebelum generate — BUKAN penolakan. Bukti
 * live 26 Des 2026 22:03 WIB: 10 varian Pamer Berjalan 15 detik
 * ditolak "template dialog terkunci (hook/CTA/tempo salah)" karena
 * script dibuat aturan lama (26-27 kata) lalu maks diketatkan jadi
 * 25 — generator menolak hasil generator sendiri dan user disuruh
 * buat ulang script AI. Script yang tidak lolos validator dibangun
 * ulang deterministik templateDialogAffiliate (harga/varian/durasi
 * terkini), pola hook lama dipertahankan bila dikenali supaya 10
 * varian tetap beda hook, seed pemanggil (id varian) jadi cadangan.
 * Script yang sudah lolos dikembalikan apa adanya.
 */
export function normalisasiTemplateDialogAffiliate(opts: {
  script: string
  cta: string
  hook?: string
  gaya?: string
  varian?: string[] | string
  durasiDetik?: number
  harga?: string
  namaProduk?: string
  seed?: number
}): HasilNormalisasiTemplateAffiliate {
  const salahAwal = validasiTemplateDialogAffiliate(opts)
  const awal = {
    hook: String(opts.hook || '').replace(/\s+/g, ' ').trim(),
    script: String(opts.script || '').replace(/\s+/g, ' ').trim(),
    cta: String(opts.cta || '').replace(/\s+/g, ' ').trim(),
  }
  if (!salahAwal.length) return { ...awal, dinormalisasi: false, salahAwal, salahAkhir: [] }
  const varian = parseVarianProdukAffiliate(opts.varian)
  const kalimatPertama = awal.script.match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/)?.[0]?.trim() || ''
  const hookLama = awal.hook || kalimatPertama
  const bangun = (seed: number) => templateDialogAffiliate({
    varian, durasiDetik: opts.durasiDetik, seed,
    harga: opts.harga || undefined, namaProduk: opts.namaProduk,
  })
  // Seed pola hook lama: hook template yang sama persis dengan hook
  // lama mempertahankan keragaman 10 varian yang sudah digenerate.
  let seedHook = -1
  if (hookLama) {
    for (let s = 0; s < POLA_HOOK_AFFILIATE.length; s++) {
      if (bangun(s).hook === hookLama) { seedHook = s; break }
    }
  }
  let hash = 0
  const bahanHash = `${awal.script}|${awal.cta}|${varian.join(',')}`
  for (let i = 0; i < bahanHash.length; i++) hash = (hash * 31 + bahanHash.charCodeAt(i)) >>> 0
  const kandidatSeed = [
    ...(seedHook >= 0 ? [seedHook] : []),
    ...(opts.seed !== undefined ? [Math.abs(Math.floor(opts.seed))] : []),
    hash,
    ...Array.from({ length: POLA_HOOK_AFFILIATE.length }, (_, i) => i),
  ]
  let terbaik: { hook: string; script: string; cta: string } | null = null
  let salahTerbaik: string[] | null = null
  const seedDicoba = new Set<number>()
  for (const seed of kandidatSeed) {
    if (seedDicoba.has(seed)) continue
    seedDicoba.add(seed)
    const tpl = bangun(seed)
    const salah = validasiTemplateDialogAffiliate({ ...opts, ...tpl })
    if (!salah.length) { terbaik = tpl; salahTerbaik = salah; break }
    if (!salahTerbaik || salah.length < salahTerbaik.length) { terbaik = tpl; salahTerbaik = salah }
  }
  const hasil = terbaik || bangun(0)
  return {
    ...hasil,
    dinormalisasi: hasil.script !== awal.script || hasil.cta !== awal.cta || hasil.hook !== awal.hook,
    salahAwal,
    salahAkhir: salahTerbaik || validasiTemplateDialogAffiliate({ ...opts, ...hasil }),
  }
}

/**
 * Script dialog varian per fase (tanpa CTA): hook penasaran + nama
 * varian pertama, lalu tiap varian tengah, terakhir varian terakhir —
 * selaras urutan fase tampil. Pengungkapan jujur bila varian terpotong.
 */
export function dialogVarianAffiliate(
  varianEfektif: string[],
  opts?: { durasiDetik?: number; seed?: number; totalVarian?: number; kataCta?: number; ringkas?: boolean },
): string {
  const varian = parseVarianProdukAffiliate(varianEfektif)
  if (!varian.length) return ''
  // 5 detik anggaran maks 8 kata total: dialog ultra ringkas menyebut
  // varian pertama + terakhir dengan terus/nah, CTA 2 kata.
  // Pengungkapan sebagian tidak diucapkan di 5 dtk (tidak muat tempo,
  // total jadi 11 kata > durasi); peringatan varian efektif di UI yang
  // menanggung kejujurannya, hook tidak menjanjikan semua varian.
  if ((opts?.durasiDetik ?? 15) === 5 && varian.length >= 2) {
    return `${varian[0]}, terus nah ${varian[varian.length - 1]}!`
  }
  if (opts?.ringkas && varian.length >= 2) {
    // Ringkas WAJIB tetap menyebut semua varian efektif berurutan dan
    // total masuk [min, target] supaya CTA selesai sebelum deadline.
    const durasiRingkas = (opts?.durasiDetik ?? 15) <= 10 ? 10 : 15
    const { min, target } = targetKataNarasiAffiliate(durasiRingkas)
    const kataCtaRingkas = opts?.kataCta || jatahKataCtaAffiliate(durasiRingkas)
    const totalRingkas = Math.max(varian.length, opts?.totalVarian || 0)
    const jujurRingkas = totalRingkas > varian.length ? `, baru sebagian tampil` : ''
    const ekor = [...varian.slice(1, -1).map((v) => `terus ${v}`), varian.length === 2 ? `terus nah ${varian[varian.length - 1]}` : `nah ${varian[varian.length - 1]}`].join(', ')
    const hookPendek = hookPenasaranAffiliate({ varian, durasiDetik: 5, seed: opts?.seed, totalVarian: opts?.totalVarian })
    const kandidat = [
      `${hookPendek} ${ekor} terakhir${jujurRingkas}.`,
      `${hookPendek} ${ekor}${jujurRingkas}!`,
      `${varian[0]}, ${ekor}${jujurRingkas}!`,
    ]
    let ringkas = kandidat.find((k) => hitungKataAffiliate(k) + kataCtaRingkas <= target) || kandidat[kandidat.length - 1]
    for (const calon of ['lihat detail dari dekat', 'jangan salah pilih ya', 'pilih favorit kamu sekarang', 'cek dulu ya']) {
      if (hitungKataAffiliate(ringkas) + kataCtaRingkas >= min) break
      if (hitungKataAffiliate(ringkas) + hitungKataAffiliate(calon) + kataCtaRingkas > target) continue
      ringkas = ringkas.replace(/[.!]$/, `, ${calon}.`)
    }
    return ringkas
  }
  const hook = hookPenasaranAffiliate({
    varian, durasiDetik: opts?.durasiDetik, seed: opts?.seed, totalVarian: opts?.totalVarian,
  })
  const total = Math.max(varian.length, opts?.totalVarian || 0)
  const geser = (Math.abs(Math.floor(opts?.seed || 0)) + Math.floor(Math.abs(Math.floor(opts?.seed || 0)) / 24)) % KLAUSA_NATURAL_AFFILIATE.length
  const klausa = (i: number) => KLAUSA_NATURAL_AFFILIATE[(i + geser) % KLAUSA_NATURAL_AFFILIATE.length]
  // Satu napas percakapan jualan, bukan katalog: hook, lalu varian
  // tengah/last dengan penghubung lisan + klausa manfaat menempel.
  const tengah = varian.slice(1, -1).map((v, i) => !opts?.ringkas && i === 0 && varian.length <= 3 ? `terus ${v} ini ${klausa(i)}` : `terus ${v}`)
  const terakhir = varian[varian.length - 1]
  // Badan berotasi per seed: produk 2 varian (mis. kaos 2 warna) yang
  // digenerate 10-20 script tidak berbagi badan kalimat persis sama —
  // kombinasi hook(24) x penutup x tambahan x CTA membuat tiap seed
  // dialognya benar-benar berbeda, bukan cuma hook-nya.
  const PENUTUP_DUA = [
    `terus nah ${terakhir} pasangannya, tinggal pilih favorit kamu`,
    `terus nah ${terakhir} bedanya, kamu tim mana`,
    `terus nah ${terakhir} terakhir, keduanya siap tampil`,
    `terus nah ${terakhir} satunya, tinggal pilih yang cocok`,
    `terus nah ${terakhir} terakhir, jangan salah pilih`,
    `terus nah ${terakhir} pasangannya, lihat beda dari dekat`,
  ]
  const PENUTUP_BANYAK = [
    `nah ${terakhir} terakhir`,
    `nah ${terakhir} terakhir, tinggal pilih`,
    `nah ${terakhir} terakhir`,
    `nah ${terakhir} terakhir, kamu pilih mana`,
  ]
  const penutup = varian.length === 2
    ? opts?.ringkas ? `terus nah ${terakhir} terakhir` : PENUTUP_DUA[geser % PENUTUP_DUA.length]
    : varian.length >= 3
      ? opts?.ringkas ? `nah ${terakhir} terakhir` : PENUTUP_BANYAK[geser % PENUTUP_BANYAK.length]
      : ''
  const jujur = total > varian.length && !hook.includes('sebagian tampil')
    ? `, baru sebagian tampil`
    : ''
  let dialog = penutup ? `${hook} ${[...tengah, penutup].join(', ')}${jujur}.` : hook
  const maksScript = targetKataNarasiAffiliate(opts?.durasiDetik ?? 15).target - (opts?.kataCta || jatahKataCtaAffiliate(opts?.durasiDetik ?? 15))
  if (hitungKataAffiliate(dialog) > maksScript && varian.length === 2) {
    dialog = `${hook} terus nah ${terakhir} terakhir${jujur}.`
    if (hitungKataAffiliate(dialog) > maksScript) {
      const hookPendek2 = hookPenasaranAffiliate({ varian, durasiDetik: 5, seed: opts?.seed, totalVarian: opts?.totalVarian })
      dialog = `${hookPendek2} terus nah ${terakhir} terakhir${jujur}.`
    }
  }
  if (hitungKataAffiliate(dialog) > maksScript && varian.length >= 3) {
    const tengahPolos = varian.slice(1, -1).map((v) => `terus ${v}`)
    dialog = `${hook} ${[...tengahPolos, penutup].join(', ')}${jujur}.`
    if (hitungKataAffiliate(dialog) > maksScript) {
      dialog = `${hook} ${[...tengahPolos, `nah ${terakhir} terakhir`].join(', ')}${jujur}.`
    }
  }
  // Isi durasi hanya dengan klausa lisan pendek menempel sebelum
  // penutup bila masih jauh dari target; jangan kalimat katalog baru.
  const durasi = opts?.durasiDetik ?? 15
  const jatahScript = targetKataNarasiAffiliate(durasi).target - (opts?.kataCta || jatahKataCtaAffiliate(durasi))
  const tambahan = ['jangan buru-buru memilih', 'lihat sampai akhir ya', 'terakhir jangan lewat ya', 'cek detail dari dekat', 'bandingkan keduanya dulu ya', 'pilih favorit kamu sekarang', 'santai banget ya', 'rapi banget ya', 'enak banget ya', 'keren banget ya', 'buat harian ya']
  const minScript = targetKataNarasiAffiliate(durasi).min - (opts?.kataCta || jatahKataCtaAffiliate(durasi))
  for (let i = 0; i < tambahan.length; i++) {
    if (hitungKataAffiliate(dialog) >= Math.max(minScript, jatahScript - 2)) break
    const calon = tambahan[(i + geser) % tambahan.length]
    if (dialog.toLowerCase().includes(calon) || klausaMengulangAffiliate(dialog, calon)) continue
    if (hitungKataAffiliate(dialog) + hitungKataAffiliate(calon) > jatahScript) continue
    dialog = dialog.replace(/\.$/, `, ${calon}.`)
  }
  return dialog
}

/**
 * Ciri bentuk wajib dari kata tipe di nama varian. Bukti live 24 Des 2026:
 * "Kemeja Biru" tampil tetap seperti kaos biru karena prompt lama hanya
 * bilang warna/tipe berubah — model mengganti warna saja. Ciri bentuk
 * disebut eksplisit per varian supaya potongannya ikut berubah.
 */
const CIRI_BENTUK_VARIAN: Array<[RegExp, string]> = [
  [/\bkemeja\b|button[- ]?up shirt/i, 'a collared button-up shirt — pointed shirt collar, a visible row of buttons down the front placket, and shirt sleeves with cuffs; NOT a plain t-shirt'],
  [/\bpolo\b/i, 'a polo shirt — knitted polo collar with a short button placket at the neck'],
  [/\bhoodie\b/i, 'a hoodie — a visible hood resting behind the neck and a front kangaroo pocket'],
  [/\bkaos\b|t-?shirt|tee\b/i, 'a plain t-shirt — round crew neckline, short sleeves, and NO collar and NO buttons'],
  [/\bblazer\b/i, 'a blazer — structured lapels, front button opening, and tailored blazer sleeves; NOT a plain t-shirt or cardigan'],
  [/\bouter\b/i, 'an outer layer — an open-front outer garment worn over a top, with its outer silhouette clearly visible'],
  [/\bdenim\b/i, 'denim fabric — visible denim weave, stitching, and jeans-style pockets/seams'],
  [/\bjaket\b|jacket|bomber|parka/i, 'a jacket — front zipper or snap opening, jacket collar/hood, and long jacket sleeves'],
  [/\bsweater\b|rajut|knit|cardigan/i, 'a knitted sweater/cardigan — visible knit texture and ribbed cuffs and hem'],
  [/\bblus\b|blouse/i, 'a blouse — soft feminine cut with its blouse neckline and sleeves'],
  [/\bgamis\b|dress|gaun/i, 'a long dress/gamis — a flowing full-length garment shape, not a top'],
  [/\brok\b|skirt/i, 'a skirt — waistband at the top and a flared skirt silhouette'],
  [/\bcelana\b|pants|trousers|jeans|legging|shorts/i, 'pants — waistband, two separate leg openings, and full trouser legs'],
  [/\bhijab\b|kerudung|pashmina/i, 'a hijab/scarf — draped flowing fabric folds, shown as a headscarf piece'],
  [/\bsepatu\b|shoes|sneakers|sandal/i, 'a pair of shoes/sandals — both left and right shoe shown together'],
  [/\btas\b|bag|ransel|backpack|dompet|wallet/i, 'a bag — bag body with its strap/handle and zipper clearly visible'],
  [/\btopi\b|cap|hat/i, 'a cap/hat — crown and brim/visor clearly visible'],
]

function ciriBentukVarian(nama: string): string {
  for (const [pola, ciri] of CIRI_BENTUK_VARIAN) {
    if (pola.test(nama)) return ciri
  }
  return 'the exact product type named in the variant, with that type\'s characteristic shape and details clearly visible'
}

export interface SegmenVarianAffiliate {
  varian: string
  /** Detik mulai segmen (0 = awal video). */
  mulai: number
  /** Detik selesai segmen (= mulai segmen berikutnya / akhir video). */
  selesai: number
}

/** Format detik untuk prompt Inggris: 5, 2.5, 7.5 (tanpa .0 berlebih). */
function formatDetikPrompt(n: number): string {
  return String(Math.round(n * 10) / 10)
}

/**
 * Timeline segmen pamer varian: durasi video dibagi rata per varian
 * (15 dtk 3 varian → 0-5, 5-10, 10-15; 10 dtk 4 varian → 0-2.5 dst).
 * Durasi kosong/tidak valid = 15 (default affiliate). Bukti live
 * 24 Des 2026: tanpa timeline eksplisit, blok lip-sync menenggelamkan
 * ganti outfit/latar — model memakai satu atasan rajut krem sepanjang
 * video. Segmen berwaktu membuat tiap varian punya jatah tampil tegas.
 */
export function segmenVarianAffiliate(
  varianInput?: string | string[] | null,
  durasiDetik?: number,
): SegmenVarianAffiliate[] {
  const varian = parseVarianProdukAffiliate(varianInput)
  const d = Number(durasiDetik)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  if (!varian.length) return []
  const per = durasi / varian.length
  return varian.map((v, i) => ({
    varian: v,
    mulai: Math.round(i * per * 10) / 10,
    selesai: i === varian.length - 1 ? durasi : Math.round((i + 1) * per * 10) / 10,
  }))
}

/** Warna Indonesia di nama varian -> Inggris tegas untuk prompt pendek. */
const WARNA_VARIAN_EN: Array<[RegExp, string]> = [
  [/merah[- ]muda/i, 'PINK'], [/abu[- ]abu/i, 'GREY'],
  [/\bhitam\b/i, 'BLACK'], [/\bputih\b/i, 'WHITE'], [/\bbiru\b/i, 'BLUE'],
  [/\bmerah\b/i, 'RED'], [/\bhijau\b/i, 'GREEN'], [/\bkuning\b/i, 'YELLOW'],
  [/\bpink\b|merah muda/i, 'PINK'], [/\bungu\b/i, 'PURPLE'],
  [/\bcokelat\b|coklat/i, 'BROWN'], [/\babu\b|abu-abu/i, 'GREY'],
  [/\bkrem\b|cream/i, 'CREAM'], [/\bbeige\b/i, 'BEIGE'],
  [/\boranye\b|orange|jingga/i, 'ORANGE'], [/\bmarun\b|maroon/i, 'MAROON'],
  [/\bnavy\b/i, 'NAVY'], [/\btoska\b/i, 'TEAL'], [/\blilac\b/i, 'LILAC'],
  [/\bgold\b|emas/i, 'GOLD'], [/\bsilver\b|perak/i, 'SILVER'],
  [/\bterracotta\b|terakota/i, 'TERRACOTTA'], [/\bdenim\b/i, 'DENIM BLUE'],
]

function warnaVarianEn(nama: string): string {
  for (const [pola, warna] of WARNA_VARIAN_EN) if (pola.test(nama)) return warna
  return ''
}

/** Ciri bentuk versi pendek untuk prompt inti (satu frasa, bukan paragraf). */
function ciriSingkatVarian(nama: string): string {
  if (/\bkemeja\b|button[- ]?up/i.test(nama)) return 'collared button-up shirt, buttons down the front, NOT a t-shirt'
  if (/\bpolo\b/i.test(nama)) return 'polo shirt with knitted collar'
  if (/\bhoodie\b/i.test(nama)) return 'hoodie with hood and kangaroo pocket'
  if (/\bkaos\b|t-?shirt/i.test(nama)) return 'plain t-shirt, round neck, short sleeves, no collar, no buttons'
  if (/\bblazer\b/i.test(nama)) return 'blazer with lapels and front button'
  if (/\bouter\b/i.test(nama)) return 'open-front outer layer'
  if (/\bdenim\b/i.test(nama)) return 'denim garment with visible denim stitching'
  if (/\bjaket\b|jacket/i.test(nama)) return 'jacket with front zipper'
  if (/\bsweater\b|rajut|knit|cardigan/i.test(nama)) return 'knitted sweater'
  if (/\bblus\b|blouse/i.test(nama)) return 'blouse'
  if (/\bgamis\b|dress|gaun/i.test(nama)) return 'long flowing dress'
  if (/\brok\b|skirt/i.test(nama)) return 'skirt'
  if (/\bcelana\b|pants|jeans/i.test(nama)) return 'pants with two legs'
  if (/\bhijab\b|kerudung/i.test(nama)) return 'draped hijab'
  return 'exactly the product type named in the variant'
}

/** Latar segmen versi pendek — beda jelas, satu frasa. */
const LATAR_SINGKAT_VARIAN = [
  'warm cream studio', 'bright white studio', 'pastel-blue room',
  'green plant corner', 'dark studio, warm spotlight', 'sunny cafe terrace',
  'beige linen backdrop', 'grey concrete studio',
]

/**
 * Prompt INTI PENDEK pamer varian berorang/berjalan — satu blok tegas
 * menggantikan tumpukan blok lip-sync + staging berjalan + timeline
 * panjang + video_prompt AI. Bukti live 24 Des 2026 15:38 WIB: prompt
 * final 8.618 karakter/7 blok berlapis membuat outfit ketiga segmen
 * meleset total (sweater krem, blazer, coat, jaket kulit/denim — bukan
 * Kaos Hitam/Putih/Kemeja Biru) walau script/narasi/lip-sync/latar
 * lulus. Model video mengabaikan outfit di tengah lautan instruksi.
 * Di sini outfit segmen adalah pakaian SATU-SATUNYA yang boleh dipakai,
 * disebut dengan warna Inggris tegas + larangan atasan lain, jalan
 * terlihat lewat framing paha-ke-atas (langkah + latar bergerak) dengan
 * wajah tetap besar untuk lip-sync. Builder TIDAK lagi menyertakan
 * video_prompt AI untuk gaya ini.
 */
export function promptIntiVarianBerorangAffiliate(
  varianInput: string | string[],
  opts?: { berjalan?: boolean; durasiDetik?: number; latarSeed?: number; kataCta?: number },
): string {
  const varian = varianEfektifAffiliate(varianInput, opts?.durasiDetik ?? 15, opts?.kataCta).efektif
  const segmen = segmenVarianAffiliate(varian, opts?.durasiDetik)
  const durasi = segmen.length ? segmen[segmen.length - 1].selesai : 15
  const aksi = opts?.berjalan
    ? 'she walks SLOWLY toward the camera (visible steps, gentle sway, background moving past her; camera tracks backward)'
    : 'she faces the camera'
  const barisSegmen = segmen.map((sg, i) => {
    const warna = warnaVarianEn(sg.varian)
    return `SEGMENT ${i + 1} (${formatDetikPrompt(sg.mulai)}-${formatDetikPrompt(sg.selesai)}s) — HARD CUT IN: ${aksi}, TALKING with clearly moving lips in lip-sync, wearing EXACTLY variant ${i + 1} "${sg.varian}": ONLY a ${warna ? `${warna} ` : ''}${ciriSingkatVarian(sg.varian)}${warna ? `, her whole torso ${warna}` : ''}; background: ${LATAR_SINGKAT_VARIAN[(i + Math.abs(Math.floor(opts?.latarSeed || 0))) % LATAR_SINGKAT_VARIAN.length]}.`
  }).join('\n')
  return [
    (opts?.berjalan ? 'TALKING WALKING MODEL — LIP-SYNC FIRST: ' : 'TALKING PRESENTER — LIP-SYNC FIRST: ')
    + `vertical 9:16, ${formatDetikPrompt(durasi)} seconds, exactly ${segmen.length} hard-cut segments. `
    + 'One Indonesian woman, same face and hairstyle in every segment, '
    + (opts?.berjalan
      ? 'MEDIUM SHOT framed from mid-thigh up so her walking steps are visible, her face LARGE in the upper frame, '
      : 'MEDIUM SHOT framed from the waist up, her face LARGE, ')
    + 'talking directly to the camera the WHOLE video: mouth opens and closes articulating every syllable in lip-sync from the first second until the CTA ends, never a closed-mouth smile, never looking away. '
    + 'EQUAL PRIORITY, NOTHING CANCELS ANYTHING: lip-sync talking, '
    + (opts?.berjalan ? 'slow walking toward the camera, ' : '')
    + 'outfit change and background change at every hard cut are ALL mandatory.',
    barisSegmen,
    'OUTFIT RULE: in each segment the listed variant is the ONLY top she may wear — no sweater, blazer, coat, jacket, knit top, or any other top outside the segment variant, and never the same outfit across segments. '
    + 'STRICTLY NEVER one neutral cream/beige/grey knit top for the whole video. '
    + 'At each hard cut BOTH outfit and background visibly change; she keeps talking'
    + (opts?.berjalan ? ' and walking' : '')
    + ' across the cuts. No text burned into the video.',
  ].join('\n')
}

/** Latar berbeda per segmen berorang — bergilir, tidak pernah sama berurutan. */
const LATAR_BERORANG_VARIAN = [
  'a bright warm studio with a soft cream backdrop and window light',
  'a clean white studio with crisp daylight',
  'a soft pastel-blue room with cozy shelves',
  'a fresh green plant-filled corner with natural sunlight',
  'an elegant dark studio backdrop with a warm spotlight',
  'a cheerful sunny outdoor cafe terrace',
  'a calm beige linen studio backdrop with gentle diffused light',
  'a modern grey concrete studio with cool light',
]

/** Suasana/latar berbeda per varian — bergilir, tidak pernah sama berurutan. */
const SUASANA_VARIAN = [
  'a warm wooden tabletop in soft morning window light',
  'a clean bright white studio background with crisp daylight',
  'a soft pastel-blue backdrop in a relaxed cozy room',
  'a fresh green plant-filled corner with natural sunlight',
  'an elegant dark backdrop with warm spotlight',
  'a cheerful sunny outdoor cafe table setting',
  'a calm beige linen backdrop with gentle diffused light',
  'a modern grey concrete surface with cool studio light',
]

/**
 * Blok staging "pamer varian" untuk prompt video: produk berganti varian
 * (warna/tipe) satu per satu, tiap varian terbaca, BENTUK mengikuti tipe
 * varian, dan suasana/latar berganti jelas tiap varian. POV = tangan
 * mengangkat/menunjukkan tiap varian (tidak berubah). Berorang/berjalan =
 * TIMELINE SEGMEN berwaktu eksplisit per varian: bukti live 24 Des 2026
 * 15:12 WIB, tanpa segmen tegas blok lip-sync menenggelamkan staging
 * varian — lip-sync lulus tapi outfit rajut krem yang sama sepanjang
 * video, latar tidak berganti, jalan tidak terbukti. Tiap segmen wajib
 * memuat SEMUA unsur sekaligus: (jalan pelan) + wajah besar bicara
 * lip-sync + outfit persis varian segmen itu + latar berbeda, hard cut
 * antar segmen. Kosong bila <2 varian (satu varian bukan pamer).
 */
export function stagingVarianProdukAffiliate(
  varianInput?: string | string[] | null,
  opts?: { pov?: boolean; berjalan?: boolean; durasiDetik?: number; latarSeed?: number; kataCta?: number },
): string {
  const semuaVarian = parseVarianProdukAffiliate(varianInput)
  if (semuaVarian.length < 2) return ''
  // Hanya varian efektif per durasi yang tampil; sisanya tidak dijanjikan.
  const varian = varianEfektifAffiliate(semuaVarian, opts?.durasiDetik ?? 15, opts?.kataCta).efektif
  const geserLatar = Math.abs(Math.floor(opts?.latarSeed || 0))
  const daftar = varian.map((v, i) => `${i + 1}) ${v}`).join(', ')
  if (opts?.pov) {
    const rincian = varian.map((v, i) =>
      `Variant ${i + 1} "${v}": show ${ciriBentukVarian(v)}, in the color named in the variant, presented on ${SUASANA_VARIAN[(i + geserLatar) % SUASANA_VARIAN.length]}.`,
    ).join(' ')
    return [
      `VARIANT SHOWCASE: this product comes in ${varian.length} variants and ALL of them must be shown one by one, in this order: ${daftar}. `
      + 'Each variant lies flat on the table or is held up by the hands with empty sleeves — never worn by a person, no presenter or model appears. The hands lift and show each variant one by one close to the camera — hold it up so its shape details are clearly visible, rotate and flip it, pinch the material, then a clear hard cut to the next variant in its new setting. Camera angle and distance CHANGE with every variant (45-degree side dolly-in, top-down flat lay, low side arc, macro detail push-in, three-quarter opposite side) — never the same static top-down framing twice. Still ONLY hands visible, no face or person. '
      + rincian + ' '
      + 'SHAPE MUST CHANGE WITH THE TYPE: each variant is a DIFFERENT garment/product cut exactly as its type says — when the type differs, the shape differs too; never show the same garment in a different color and call it another type. '
      + 'SCENE MUST CHANGE WITH EVERY VARIANT: the background, surface, and lighting are clearly different for each variant as described above, with a clean hard cut between variants — never keep the same table/background for the whole video. '
      + 'Give each variant enough screen time to be clearly seen and recognized before moving to the next; never show two variants morphing into each other, and never skip a variant. '
      + 'Brand identity, logo placement, fabric/material quality, and overall product quality stay consistent across variants — only the color, the type/shape, and the scene change as listed. '
      + 'The product stays large, sharp, and the main focus in every variant. '
      + 'Each variant stays on screen while the voiceover names that exact variant (first variant with the hook, last variant with the final CTA) — never show a variant while another variant is being named. '
      + (semuaVarian.length > varian.length ? `Only these ${varian.length} of ${semuaVarian.length} variants appear in this video; do not show any other variant. ` : '')
      + 'Do not burn variant names as text into the video; the narration names them. '
      + 'ONE full-screen scene at a time: strictly NO grid, panel, storyboard, collage, or split-screen visible in the video.',
    ].join('\n')
  }
  const segmen = segmenVarianAffiliate(varian, opts?.durasiDetik)
  const durasi = segmen[segmen.length - 1].selesai
  const aksiSegmen = opts?.berjalan
    ? 'she walks SLOWLY toward the camera (visible slow steps, gentle body sway, background scenery moving past her) in a waist-up MEDIUM SHOT, face LARGE facing the camera, TALKING with clearly moving lips in lip-sync the whole segment'
    : 'she faces the camera in a waist-up MEDIUM SHOT, face LARGE, TALKING with clearly moving lips in lip-sync the whole segment while wearing/showing the variant'
  const barisSegmen = segmen.map((sg, i) =>
    `SEGMENT ${i + 1} (${formatDetikPrompt(sg.mulai)}-${formatDetikPrompt(sg.selesai)}s) — HARD CUT IN: ${aksiSegmen}, wearing EXACTLY variant ${i + 1} "${sg.varian}": ${ciriBentukVarian(sg.varian)}, in the exact color named in the variant, the outfit filling her torso large, sharp, and clearly readable; background: ${LATAR_BERORANG_VARIAN[(i + geserLatar) % LATAR_BERORANG_VARIAN.length]}, clearly different from every other segment.`,
  ).join(' ')
  return [
    `VARIANT SHOWCASE — MANDATORY SEGMENT TIMELINE: this ${formatDetikPrompt(durasi)}-second video has exactly ${varian.length} segments, one per variant, in this order: ${daftar}. `
    + 'Lip-sync talking'
    + (opts?.berjalan ? ', slow walking, ' : ', ')
    + 'the outfit change, and the background change are ALL equally mandatory in EVERY segment — none may be dropped or traded for another. '
    + barisSegmen + ' '
    + 'At every segment hard cut BOTH the outfit AND the background visibly change to the next segment exactly as listed; the same person, same face, and same hairstyle continue across all segments, and she never stops talking with moving lips at the cuts. '
    + 'OUTFIT MUST BE EXACTLY THE SEGMENT VARIANT: the color and type named in the variant are what she wears in that segment (a black t-shirt segment is truly black, a white t-shirt segment is truly white, a blue shirt segment is a blue collared button-up shirt). '
    + 'STRICTLY NEVER one neutral cream/beige/grey knit top or any same outfit for the whole video, never a plain top that hides which variant is being shown. '
    + 'SHAPE MUST CHANGE WITH THE TYPE: each variant is a DIFFERENT garment/product cut exactly as its type says — when the type differs, the shape differs too; never show the same garment in a different color and call it another type. '
    + 'SCENE MUST CHANGE WITH EVERY SEGMENT: background and lighting are clearly different in each segment as listed — never keep the same background for the whole video. '
    + 'Never show two variants morphing into each other, never skip or merge a segment, and never a distant full-body shot, turning her back, or a silent closed-mouth smile. '
    + 'Brand identity, logo placement, fabric/material quality, and overall product quality stay consistent across segments — only the outfit color/type and the background change as listed. '
    + 'Do not burn variant names as text into the video; the narration names them.',
  ].join('\n')
}

/**
 * Panduan script (Indonesia) agar narasi menyebut pilihan varian + CTA.
 * Berorang/berjalan: VIDEO_PROMPT wajib struktur segmen berwaktu per
 * varian (outfit + latar per segmen + bicara lip-sync), selaras timeline
 * stagingVarianProdukAffiliate supaya video_prompt AI tidak menenggelamkan
 * ganti outfit/latar. POV tetap panduan lama.
 */
export function panduanVarianProdukAffiliate(
  varianInput?: string | string[] | null,
  opts?: { pov?: boolean; berjalan?: boolean; hanger?: boolean; durasiDetik?: number },
): string {
  const varian = parseVarianProdukAffiliate(varianInput)
  if (varian.length < 2) return ''
  const durasi = opts?.durasiDetik ?? 15
  // Varian efektif per durasi: hanya ini yang tampil + disebut. Bila
  // terpotong, script wajib mengungkap jujur "Baru k/n tampil." dan
  // dilarang menjanjikan semua varian.
  const { efektif, terlewat } = varianEfektifAffiliate(varian, durasi)
  const jujur = terlewat.length
    ? ` VIDEO ${durasi} DETIK INI HANYA MENAMPILKAN ${efektif.length} DARI ${varian.length} VARIAN: ${efektif.join(' → ')} (pertama, tengah berurutan, terakhir sebagai payoff). Narasi WAJIB mengungkap jujur dengan kalimat "Baru sebagian tampil." dan DILARANG menyebut/menjanjikan varian yang tidak tampil (${terlewat.join(', ')}).`
    : ''
  const strukturDialog = ` STRUKTUR DIALOG PER FASE (selaras varian tampil): kalimat pertama = hook penasaran + nama ${efektif[0]}; fase tengah menyebut ${efektif.length > 2 ? efektif.slice(1, -1).join(', ') : 'varian berikutnya'} saat varian itu tampil; fase terakhir menyebut ${efektif[efektif.length - 1]} lalu CTA utuh (termasuk harga) — payoff hook dibayar di varian terakhir.`
  if (opts?.hanger) {
    return `PAMER VARIAN PEGANG HANGER: produk ini punya ${varian.length} varian: ${varian.join(', ')}.${jujur} Narasi WAJIB menyebut NAMA VARIAN PERSIS seperti tertulis itu, lengkap dan BERURUTAN (${efektif.join(' → ')}), sejalan urutan hanger yang diangkat presenter, lalu tutup CTA utuh saat dua varian terakhir dibandingkan kiri-kanan.${strukturDialog} DILARANG menyebut warna atau tipe apa pun di luar daftar varian tampil itu — jangan mengarang warna/tipe contoh lain. BENTUK pakaian di hanger mengikuti tipe varian (kemeja berkerah berkancing, kaos kerah bulat tanpa kancing, hoodie bertudung berkantong, blazer berlapel, outer terbuka, denim berjahitan denim, dst — bukan pakaian sama ganti warna). VIDEO_PROMPT CUKUP SINGKAT 1-2 kalimat bahasa Inggris (suasana umum saja): prompt final natural presenter BERJALAN santai multi-scene sambil mengangkat tiap varian tampil di hanger kayu ke depan dada, menukar hanger tanpa berhenti berjalan/berbicara, fase terakhir memegang dua hanger sekaligus kiri-kanan, outfit presenter sendiri tetap sama sepanjang video, latar sama atau berubah ringan saja, dan lip-sync dibangun otomatis oleh sistem dari daftar varian — jangan tulis struktur fase/outfit panjang di video_prompt. DILARANG outfit presenter ikut berganti mengikuti varian, DILARANG pakaian di hanger menutupi wajah/mulut presenter, dan DILARANG grid/panel/storyboard/kolase tampil di video (satu adegan penuh).`
  }
  const dasar = `PAMER VARIAN: produk ini punya ${varian.length} varian: ${varian.join(', ')}.${jujur} Narasi WAJIB menyebut NAMA VARIAN PERSIS seperti tertulis itu, lengkap dan BERURUTAN (${efektif.join(' → ')}), sejalan urutan varian yang ditampilkan video, lalu tutup CTA affiliate utuh termasuk harga.${strukturDialog} DILARANG menyebut warna atau tipe apa pun di luar daftar varian tampil itu — jangan mengarang warna/tipe contoh lain, dan jangan hanya menyebut warnanya saja tanpa nama varian lengkapnya. VIDEO_PROMPT harus menampilkan varian tampil berganti satu per satu sesuai urutan itu, tiap varian terbaca jelas, BENTUK mengikuti tipe varian (kemeja berkerah berkancing, kaos kerah bulat tanpa kancing, hoodie bertudung berkantong, blazer berlapel, outer terbuka, denim berjahitan denim, dst — bukan pakaian sama ganti warna), dan suasana/latar/cahaya berganti jelas tiap varian dengan potongan transisi yang tegas. DILARANG grid/panel/storyboard/kolase tampil di video — satu adegan penuh sejak frame pertama.`
  if (opts?.pov) return dasar
  return dasar
    + ' VIDEO_PROMPT CUKUP SINGKAT 1-2 kalimat bahasa Inggris (suasana umum saja): prompt final natural transisi outfit per varian, '
    + (opts?.berjalan ? 'jalan pelan, ' : '')
    + 'lip-sync, dan latar per segmen dibangun otomatis oleh sistem dari daftar varian — jangan tulis struktur segmen/outfit panjang di video_prompt. '
    + 'DILARANG menyebut outfit lain di luar varian (sweater/blazer/coat/jaket/atasan netral) di video_prompt.'
}


/**
 * Blok ucapan PENUTUP prompt affiliate — satu sumber untuk client+server.
 *
 * Revisi Citra 24 Des 2026 15:44 WIB: lip-sync gaya berorang jelek karena
 * suara yang terdengar adalah TTS overlay yang ditempel sesudah generate,
 * sedangkan mulut model bergerak mengikuti ucapannya sendiri — dua sumber,
 * timing tidak pernah sinkron. Padahal generate affiliate memakai Omni
 * Flash 1.2 yang mampu mengucapkan dialog Indonesia persis dari prompt
 * (bukti Dracin: dialog + lip-sync otomatis dari model, tanpa TTS).
 * Karena itu gaya BERORANG (termasuk model berjalan): dialog diucapkan
 * SENDIRI oleh model sebagai audio native Omni 1.2, TANPA narrator/
 * voiceover terpisah. POV tangan saja tetap voiceover (tidak ada mulut).
 */
export function blokUcapanAffiliate(opts: {
  script: string
  cta?: string
  durasiDetik?: number
  pov: boolean
  berjalan?: boolean
  pamerVarian?: boolean
  hanger?: boolean
}): string {
  const teks = [String(opts.script || '').trim(), String(opts.cta || '').trim()].filter(Boolean).join(' ')
  const durasi = Number(opts.durasiDetik)
  const adaDurasi = Number.isFinite(durasi) && durasi > 0
  const kataCta = hitungKataAffiliate(opts.cta || '')
  const deadline = deadlineUcapanAffiliate(durasi)
  const mulaiCta = Math.max(0, Math.round((deadline - kataCta / KATA_PER_DETIK_NARASI_AFFILIATE) * 10) / 10)
  const pace = adaDurasi
    ? `The video is exactly ${durasi} seconds long. Start speaking immediately and pace the Indonesian speech naturally at about 1.8 words per second without rushing, with a short breath pause between sentences; ALL speech must finish by second ${deadline} (1.0 second before the video ends) — the final CTA sentence starts around second ${mulaiCta} and stays intact before that deadline, never cut off mid-word at the end. `
    : 'Start speaking immediately, pace the Indonesian speech naturally, put the final CTA sentence near the end, and finish all speech 1.0 second before the final second, never cut off mid-word; after that deadline the presenter stops speaking, closes the mouth, and holds the final pose in silence. '
  // Audit live 25 Des 2026: durasi pas tapi di akhir muncul kata-kata
  // anomali seperti bahasa planet. Pemicunya celah hening sesudah
  // dialog selesai (model mengisi sisa waktu dengan bunyi karangan)
  // dan CTA yang dikutip dua kali di prompt. Aturannya: hanya kata
  // dialog yang boleh berbunyi; celah dan ekor video = hening total.
  const antiGibberish = 'ANTI-GIBBERISH RULE: every sound spoken must be a real Indonesian word from the dialogue above, pronounced clearly. '
    + 'STRICTLY NO invented syllables, no mumbling, no humming, no filler sounds, no made-up language, and no extra word after the final CTA word. '
    + 'If a line ends before its time window ends, stay completely silent with the mouth closed until the next line — never fill silence or remaining time with any sound. '
  if (opts.pov) {
    // POV tangan saja: voiceover diucapkan LANGSUNG oleh Omni Flash
    // 1.2 sebagai audio native (revisi 25 Des 2026: TTS overlay
    // terdengar kaku/tidak natural), bukan TTS yang ditempel sesudah.
    return `VOICEOVER LOCK — native Omni Flash 1.2 voiceover, spoken directly by the model in this video's audio track, NO text-to-speech track added later, NEVER music-only or silent. SAY EXACTLY THIS, word for word, and NOTHING else: "${teks}"\n`
      + 'Rules: one clear, natural Indonesian off-camera narrator voiceover speaks these lines; the narrator is NOT in the scene, nobody speaks on camera, and the voice is LOUDER than any background music. The FIRST spoken word at second 0 is the first word of this voiceover (the hook) — speech starts immediately, no silent or music-only opening, no greeting or introduction before it. Do not improvise, paraphrase, add, remove, or repeat words, or add extra dialogue; each word once; no English speech. '
      + pace + antiGibberish
      + (opts.cta?.trim() ? 'FINAL SENTENCE LOCK: the last spoken sentence is the CTA at the end of the voiceover above, word for word, never replaced and never repeated. After it, complete silence until the video ends. ' : '')
      + 'The voice must be LOUD, crystal-clear, natural, close-mic with no echo/reverb, and in the foreground; background music optional but must stay quiet under the voice.'
  }
  return `DIALOGUE — native Omni Flash 1.2 speech spoken by the woman herself on camera, NO narrator and NO separate voiceover track. SAY EXACTLY THIS, word for word, and NOTHING else: "${teks}"\n`
    + 'Rules: the FIRST word she speaks at second 0 is the first word of this dialogue (the hook) — strictly NO greeting or introduction before it; she speaks this exact Indonesian dialogue herself, each word once; do not improvise, paraphrase, add or remove words, or add other dialogue. '
    + pace + antiGibberish
    + (opts.pamerVarian
      ? 'LIP-SYNC IS MANDATORY: mouth opens and closes articulating every syllable of her own speech until the CTA finishes, outfit and background change at every segment hard cut exactly as listed above. '
      : aturanLipSyncAffiliate({ berjalan: opts.berjalan, pamerVarian: opts.pamerVarian }))
    + 'Her voice must be LOUD, crystal-clear, close-mic with no echo/reverb, and in the foreground; background music optional but must stay quiet under her voice.'
}

/** Ciri bentuk versi Indonesia singkat untuk prompt natural. */
function ciriSingkatVarianId(nama: string): string {
  if (/\bkemeja\b|button[- ]?up/i.test(nama)) return 'kemeja berkerah berkancing di depan, bukan kaos'
  if (/\bpolo\b/i.test(nama)) return 'kaos polo berkerah rajut'
  if (/\bhoodie\b/i.test(nama)) return 'hoodie bertudung dengan kantong depan'
  if (/\bkaos\b|t-?shirt/i.test(nama)) return 'kaos polos kerah bulat lengan pendek tanpa kancing'
  if (/\bblazer\b/i.test(nama)) return 'blazer berkerah lapel berkancing depan'
  if (/\bouter\b/i.test(nama)) return 'outer terbuka dipakai di luar atasan'
  if (/\bdenim\b/i.test(nama)) return 'pakaian denim dengan jahitan denim terlihat'
  if (/\bjaket\b|jacket/i.test(nama)) return 'jaket dengan ritsleting depan'
  if (/\bsweater\b|rajut|knit|cardigan/i.test(nama)) return 'sweater rajut'
  if (/\bblus\b|blouse/i.test(nama)) return 'blus'
  if (/\bgamis\b|dress|gaun/i.test(nama)) return 'dress panjang mengalir'
  if (/\brok\b|skirt/i.test(nama)) return 'rok'
  if (/\bcelana\b|pants|jeans/i.test(nama)) return 'celana panjang berkaki dua'
  if (/\bhijab\b|kerudung/i.test(nama)) return 'hijab menjuntai'
  return 'persis tipe produk yang disebut namanya'
}

/** Latar natural per varian — beda jelas, satu frasa Indonesia. */
// 12 latar natural berbeda: 10 generate berurutan background-nya beda
// semua (seed berurutan), tiap fase varian juga berganti latar.
const LATAR_NATURAL_VARIAN = [
  'dinding studio krem polos terang',
  'taman hijau terbuka langit biru',
  'ruangan biru pastel rak buku',
  'teras kafe cerah siang hari',
  'studio gelap sorot cahaya hangat',
  'sudut ruangan penuh tanaman',
  'studio beton abu-abu modern',
  'latar kain linen krem lembut',
  'studio merah muda lembut bayangan halus',
  'kafe ubin hijau mint cerah',
  'dinding terakota cahaya senja keemasan',
  'latar biru navy cahaya tepi elegan',
]

/**
 * Desain visual estetik per seed (12 desain): color grade + cahaya +
 * gerakan kamera berbeda, supaya 10 generate desainnya beda semua
 * walau gaya/produk sama. Satu frasa pendek, tidak menenggelamkan
 * prompt inti (bukti live: prompt berlapis panjang diabaikan model).
 */
export const DESAIN_VISUAL_AFFILIATE = [
  'desain cahaya pagi hangat, dolly pelan',
  'desain studio terang segar, tracking halus',
  'desain senja keemasan sinematik, arc pelan',
  'desain pastel dreamy difus, push-in pelan',
  'desain studio gelap dramatis, zoom halus',
  'desain hijau segar matahari cerah, handheld halus',
  'desain minimalis abu-abu bersih, pan pelan',
  'desain krem linen hangat, tilt halus',
  'desain merah muda glow lembut, orbit pelan',
  'desain hijau mint cerah, tracking mundur',
  'desain terakota cahaya sore, dolly menyamping',
  'desain navy elegan cahaya tepi, push-in mantap',
] as const

export function desainVisualAffiliate(seed?: number): string {
  return DESAIN_VISUAL_AFFILIATE[Math.abs(Math.floor(seed || 0)) % DESAIN_VISUAL_AFFILIATE.length]
}

/** Format detik Indonesia: 5, 2,5, 7,5. */
function formatDetikId(n: number): string {
  return formatDetikPrompt(n).replace('.', ',')
}

/**
 * Bagi dialog utuh (script+CTA) jadi potongan ucapan per fase tampil,
 * SELARAS varian yang sedang tampil: fase pertama = hook + nama varian
 * pertama, fase tengah menyebut varian fase itu, fase terakhir menyebut
 * varian terakhir + CTA utuh (hanger: fase pembanding terakhir = CTA
 * utuh, varian terakhir disebut di fase solonya). Tidak ada fase kosong:
 * varian yang tidak disebut script disisipkan kalimat namanya, dan
 * script kosong dengan CTA tetap menghasilkan dialog per fase dari
 * nama varian + CTA utuh di fase terakhir. Batas potong digeser ke awal
 * klausa sebutan varian (setelah koma/titik atau kata penghubung)
 * supaya gabungan potongan tetap dialog asal bila script sudah selaras.
 */
export function bagiDialogPerFaseAffiliate(
  dialog: string,
  jumlahFase: number,
  kataCta = 0,
  varianInput?: string | string[] | null,
  opts?: { durasiDetik?: number; seed?: number; totalVarian?: number },
): string[] {
  const kata = String(dialog || '').split(/\s+/).filter(Boolean)
  const n = Math.max(1, Math.floor(jumlahFase) || 1)
  const varian = parseVarianProdukAffiliate(varianInput)
  if (!kata.length) return Array.from({ length: n }, () => '')
  const nCta = Math.max(0, Math.min(Math.floor(kataCta) || 0, kata.length))
  const badan = kata.slice(0, kata.length - nCta)
  const cta = kata.slice(kata.length - nCta).join(' ')
  const potongan: string[] = Array.from({ length: n }, () => '')
  // Fase tempat varian ke-i disebut. n == jumlah varian: varian terakhir
  // berbagi fase dengan CTA. n == varian+1 (hanger): CTA sendirian di
  // fase pembanding terakhir.
  const faseVarian = (i: number): number => {
    if (!varian.length) return 0
    if (n >= varian.length) {
      const faseTerakhir = n > varian.length ? n - 2 : n - 1
      if (varian.length === 1) return 0
      return Math.min(faseTerakhir, Math.round((i * faseTerakhir) / (varian.length - 1)))
    }
    return Math.min(n - 1, Math.floor((i * n) / varian.length))
  }
  const kalimatVarian = (i: number): string => i === 0
    ? dialogVarianAffiliate(varian, opts).match(/(?:[^.!?]|\.(?=\d))+[.!?]?/g)?.[0]?.trim() || `Ini ${varian[0]}.`
    : i === varian.length - 1 ? `Nah ${varian[i]} yang akhir ini.` : `Terus ${varian[i]} ini enak buat ganti suasana.`
  const tambah = (fase: number, teks: string) => {
    if (!teks) return
    potongan[fase] = potongan[fase]
      ? `${potongan[fase].replace(/[,;:]+$/, '')}${/[.!?…]$/.test(potongan[fase]) ? ' ' : '. '}${teks}`
      : teks
  }

  if (!badan.length) {
    // Script kosong, CTA ada: bangun dialog dari nama varian supaya
    // tiap fase tetap berbicara dan CTA utuh menutup fase terakhir.
    varian.forEach((_, i) => tambah(faseVarian(i), kalimatVarian(i)))
    const total = Math.max(varian.length, opts?.totalVarian || 0)
    if (total > varian.length && varian.length) tambah(0, `Baru sebagian tampil.`)
  } else if (varian.length) {
    const normal = (t: string) => t.toLowerCase().replace(/[^a-z0-9-]/g, '')
    const kataNormal = badan.map(normal)
    const mulaiSebutan = varian.map((v) => {
      const target = v.toLowerCase().split(/\s+/).map(normal).filter(Boolean)
      for (let i = 0; i + target.length <= kataNormal.length; i++) {
        if (target.every((t, j) => kataNormal[i + j] === t)) return i
      }
      return -1
    })
    const PENGHUBUNG_AWAL = new Set(['dan', 'atau', 'lalu', 'lanjut', 'terus', 'nah', 'sampai', 'terakhir', 'kemudian', 'ganti', 'ke', 'pakai', 'pilih', 'ada', 'ini', 'yang'])
    const awalSegmen = mulaiSebutan.map((mulai, i) => {
      if (mulai < 0) return -1
      if (i === 0) return 0
      let awal = mulai
      for (let j = mulai - 1; j >= Math.max(0, mulai - 3); j--) {
        if (/[,.;!?…]$/.test(badan[j])) { awal = j + 1; break }
        if (PENGHUBUNG_AWAL.has(normal(badan[j]))) awal = j
        else break
      }
      return awal
    })
    // Segmen teks badan di antara awal sebutan varian berurutan.
    const urut = varian.map((_, i) => i).filter((i) => awalSegmen[i] >= 0)
      .sort((a, b) => awalSegmen[a] - awalSegmen[b])
    if (urut.length && awalSegmen[urut[0]] > 0) {
      // Hook sebelum sebutan varian pertama masuk fase pertama.
      potongan[0] = badan.slice(0, awalSegmen[urut[0]]).join(' ')
    }
    urut.forEach((vi, posisi) => {
      const mulai = awalSegmen[vi]
      const selesai = posisi + 1 < urut.length ? awalSegmen[urut[posisi + 1]] : badan.length
      const teks = badan.slice(mulai, selesai).join(' ')
      const fase = faseVarian(vi)
      potongan[fase] = potongan[fase] ? `${potongan[fase]} ${teks}` : teks
    })
    if (!urut.length) potongan[0] = badan.join(' ')
    // Varian yang tidak disebut / fasenya belum memuat namanya: sisipkan.
    varian.forEach((v, i) => {
      const fase = faseVarian(i)
      if (!potongan[fase].toLowerCase().includes(v.toLowerCase())) tambah(fase, kalimatVarian(i))
    })
  } else {
    // Tanpa daftar varian: bagi badan ke fase sebelum CTA, utamakan
    // batas kalimat, minimal satu kata per fase bila kata cukup.
    const faseBadan = cta ? Math.max(1, n - 1) : n
    if (badan.length <= faseBadan) {
      badan.forEach((k, i) => { potongan[Math.min(i, faseBadan - 1)] = [potongan[Math.min(i, faseBadan - 1)], k].filter(Boolean).join(' ') })
    } else {
      let mulai = 0
      for (let f = 0; f < faseBadan; f++) {
        if (f === faseBadan - 1) { potongan[f] = badan.slice(mulai).join(' '); break }
        const ideal = Math.round((badan.length * (f + 1)) / faseBadan)
        let pilih = Math.min(Math.max(ideal, mulai + 1), badan.length - (faseBadan - f - 1))
        for (let geser = 0; geser <= 2; geser++) {
          const kandidat = [ideal - geser, ideal + geser]
            .filter((b) => b > mulai && b < badan.length - (faseBadan - f - 1) + 1)
          const akhir = kandidat.find((b) => /[.!?…]$/.test(badan[b - 1]))
          if (akhir) { pilih = akhir; break }
        }
        potongan[f] = badan.slice(mulai, pilih).join(' ')
        mulai = pilih
      }
    }
  }

  // Sebar kalimat: fase <4 kata (mis. "Lalu Kemeja Maroon." 3 kata
  // dalam 5 dtk) memancing improvisasi — pindahkan kalimat terakhir
  // fase terpanjang (bukan hook fase 0, bukan fase CTA) ke fase kurus.
  for (let f = 0; f < n; f++) {
    while (hitungKataAffiliate(potongan[f]) < 4) {
      let donor = -1; let maksKata = 8
      for (let g = 0; g < n; g++) {
        if (g === f) continue
        const kataG = hitungKataAffiliate(potongan[g])
        if (kataG > maksKata) { maksKata = kataG; donor = g }
      }
      if (donor < 0) break
      const kalimat = potongan[donor].match(/(?:[^.!?]|\.(?=\d))+[.!?…]?/g)?.map((x) => x.trim()).filter(Boolean) || []
      if (kalimat.length < 2) break
      const pindah = kalimat.pop()!
      if (hitungKataAffiliate(pindah) < 3) break
      potongan[donor] = kalimat.join(' ')
      tambah(f, pindah)
    }
  }

  // CTA utuh selalu di fase terakhir, tidak pernah terbelah.
  if (cta) tambah(n - 1, cta)
  // Tidak ada fase kosong selama ada dialog/CTA.
  const PENGISI_FASE = ['Lihat dulu ya.', 'Yang ini juga cakep.', 'Nah perhatikan yang ini.', 'Terus lihat ini.']
  for (let f = 0; f < n; f++) {
    if (!potongan[f]) potongan[f] = PENGISI_FASE[f % PENGISI_FASE.length]
  }
  return potongan
}

/** Potong teks bebas (deskripsi/catatan/video_prompt) agar prompt tetap ringkas. */
function potongRingkas(teks: string, maks: number): string {
  const t = String(teks || '').replace(/\s+/g, ' ').trim()
  return t.length <= maks ? t : `${t.slice(0, maks - 1).trimEnd()}…`
}

/**
 * Susun prompt video affiliate BERORANG secara NATURAL dan ringkas,
 * seperti prompt yang ditulis manusia langsung di UI Omni: satu adegan
 * mengalir, transisi outfit disebut sebagai kejadian dalam adegan,
 * dialog Indonesia persis dalam tanda kutip sebagai ucapan model.
 *
 * Bukti live 24 Des 2026 16:57 WIB: prompt terstruktur panjang pola
 * Dracin (contoh terukur 7.718 karakter / 10 blok meta: SCENE STAGE,
 * HARD RULES, CONTINUITY/WARDROBE LOCK, LANGUAGE LOCK, STYLE,
 * PRESENTER, ACTION TIMELINE, DIALOGUE ber-timestamp, AUDIO, NEGATIVE
 * PROMPT) membuat model jalan pelan + wajah konsisten, TAPI transisi
 * outfit tidak terjadi sama sekali (kaos hitam sepanjang video) dan
 * narasi jadi karangan generik, bukan script+CTA. Hipotesis Citra:
 * Omni bisa transisi lewat prompt dengan narasi satu utuh; yang
 * menghalangi adalah blok meta berlapis. Karena itu pengunci bahasa/
 * outfit dipertahankan seperlunya di dalam kalimat adegan, tanpa blok
 * meta. Satu builder shared = paritas client/server. POV tidak memakai
 * builder ini (voiceover tangan saja, tidak berubah).
 */
/**
 * Gender karakter dari catatan, menghormati negasi: "bukan pria, wanita
 * 25" adalah wanita; "bukan wanita, pria 30an" adalah pria. Token
 * gender terakhir yang tidak dinegasikan yang menang. Dipakai builder
 * berorang agar subjek tidak dikunci "wanita" hardcoded — keluhan
 * pengguna 24 Des 2026: foto karakter laki-laki berubah jadi wanita.
 * Tanpa catatan & tanpa foto, default lama (wanita) dipertahankan.
 */
const TOKEN_PRIA = new Set(['pria', 'laki-laki', 'cowok', 'male', 'man', 'bapak', 'ayah'])
const TOKEN_WANITA = new Set(['wanita', 'perempuan', 'cewek', 'female', 'woman', 'ibu'])
const TOKEN_NEGASI = new Set(['bukan', 'tidak', 'jangan', 'non', 'tanpa'])

function genderDariCatatan(catatan?: string | null): 'pria' | 'wanita' | null {
  const kata = String(catatan || '').toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/\s+/).filter(Boolean)
  let hasil: 'pria' | 'wanita' | null = null
  kata.forEach((k, i) => {
    const bersih = k.replace(/^non-/, '')
    const gender = TOKEN_PRIA.has(bersih) ? 'pria' : TOKEN_WANITA.has(bersih) ? 'wanita' : null
    if (!gender) return
    // Negasi hanya berlaku untuk token gender tepat sesudahnya:
    // "bukan pria, wanita 25" -> wanita, bukan ikut ternagasi.
    const dinegasikan = k.startsWith('non-') || TOKEN_NEGASI.has(kata[i - 1] || '')
    if (!dinegasikan) hasil = gender
  })
  return hasil
}

export function karakterPriaAffiliate(catatan?: string | null): boolean {
  return genderDariCatatan(catatan) === 'pria'
}

export function karakterWanitaAffiliate(catatan?: string | null): boolean {
  return genderDariCatatan(catatan) === 'wanita'
}

/**
 * Catatan karakter yang aman masuk prompt: kutipan dibuang (tidak bisa
 * menyisipkan dialog), dan bila foto karakter ada, kata gender dibuang
 * dari catatan supaya tidak bertabrakan dengan foto — gender/identitas
 * patokannya foto referensi, catatan hanya detail non-gender.
 */
export function catatanKarakterAmanAffiliate(catatan?: string | null, adaKarakter = false): string {
  let teks = bersihkanKutipanAffiliate(catatan)
  if (adaKarakter && teks) {
    teks = teks
      .replace(/\b(bukan|tidak|jangan)?\s*(pria|laki-laki|cowok|male|man|bapak|ayah|wanita|perempuan|cewek|female|woman|ibu)\b/gi, ' ')
      .replace(/\s*,\s*,/g, ',')
      .replace(/^[\s,;]+|[\s,;]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  }
  return teks
}


/**
 * Prompt POV natural satu adegan (pola berorang yang terbukti): adegan
 * tangan+produk bahasa Indonesia mengalir di depan, voiceover lock
 * sesudahnya. Bukti live 25 Des 2026: prompt POV berlapis Inggris
 * (voiceover lock + staging panjang) membuat model mengarang presenter
 * memakai produk, dan media storyboard membuat poster dianimasikan.
 * POV sekarang tanpa media storyboard (lihat siapkanMedia) dan adegan
 * ini mengunci: kamera mata pemilik tangan, hanya tangan + produk di
 * meja, pakaian tidak dipakai siapa pun.
 */
export function susunPromptPovAffiliate(opts: {
  script: string
  cta?: string
  durationSeconds?: number
  style?: string | null
  varianProduk?: string[]
  latarSeed?: number
  adaProduk?: boolean
  audioMode?: string | null
}): string {
  const d = Number(opts.durationSeconds)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  const review = String(opts.style || '').trim() === GAYA_REVIEW_POV
  const varianSemua = parseVarianProdukAffiliate(opts.varianProduk)
  const varian = varianSemua.length >= 2
    ? varianEfektifAffiliate(varianSemua, durasi, hitungKataAffiliate(opts.cta || '') || undefined).efektif
    : varianSemua
  const latar = LATAR_POV_AFFILIATE[Math.abs(Math.floor(opts.latarSeed || 0)) % LATAR_POV_AFFILIATE.length]
  const pembuka = `Video vertikal 9:16 selama ${formatDetikId(durasi)} detik, satu klip utuh, kamera POV seperti mata pemilik tangan yang melihat ke bawah ke ${latar}. `
    + 'Di seluruh video HANYA terlihat permukaan meja, dua tangan, dan produknya — tidak ada orang, wajah, kepala, badan, presenter, atau model sama sekali, dan produk tidak dipakai siapa pun. '
  let adegan: string
  if (varian.length >= 2) {
    const segmen = segmenVarianAffiliate(varian, durasi)
    const aksi = [
      'kedua tangan mengangkatnya mendekati kamera lalu merapikannya terhampar di meja, jari menelusuri kerah dan kancingnya',
      'kedua tangan membaliknya, mencubit dan meregangkan bahannya pelan, lalu mengangkatnya lagi mendekati kamera',
      'kedua tangan mengangkatnya paling dekat ke kamera, menepuk dan merapikan lengan serta sakunya, lalu mempersembahkannya di tengah frame',
    ]
    adegan = segmen.map((sg, i) => {
      const pakaian = `${sg.varian} (${ciriSingkatVarianId(sg.varian)})`
      const kalimat = i === 0
        ? `Dari detik 0 sampai ${formatDetikId(sg.selesai)}, ${pakaian} terhampar di meja dan ${aksi[0]}.`
        : `Tepat di detik ke-${formatDetikId(sg.mulai)} potong ke ${pakaian} terhampar di meja yang sama, ${aksi[Math.min(i, aksi.length - 1)]}.`
      return kalimat
    }).join(' ')
      + ' Tiap varian hanya tampil di fasenya, pakaian selalu terhampar atau dipegang tangan dengan lengan kosong menjuntai, tidak pernah dipakai orang.'
  } else if (review) {
    adegan = 'Kedua tangan mengangkat produk mendekati kamera, memutar dan membaliknya memperlihatkan semua sisi, jari menunjuk dan menelusuri detailnya, mencubit bahannya, lalu mempersembahkannya di tengah frame. Kamera bergerak hidup: mendekat, bergeser menyamping, close-up detail, lalu mundur — bukan diam dari atas saja.'
  } else {
    adegan = 'Kedua tangan meletakkan paket tersegel di meja, membuka segel dan kemasannya langkah demi langkah, mengangkat produk keluar mendekati kamera, memutar dan membaliknya memperlihatkan detailnya, lalu mempersembahkannya di tengah frame di samping kemasan terbuka. Kamera bergerak hidup: mendekat, bergeser menyamping, close-up detail, lalu mundur — bukan diam dari atas saja.'
  }
  const larangan = 'Tidak ada grid, panel, storyboard, poster, banner, teks judul, ikon keranjang, label harga, podium display, atau produk melayang sendiri; tangan terlihat memegang atau menyentuh produk di setiap shot. Visual bersih tanpa glitch: tangan anatomi normal lima jari, tidak ada jari tambahan/menyatu, produk tidak berubah bentuk/warna sendiri, tidak berkedip/morph, gerakan halus natural. ' + desainVisualAffiliate(opts.latarSeed) + '.'
  const referensi = opts.adaProduk
    ? 'Produknya sama persis seperti foto referensi produk (bentuk dan warna, polos tanpa tulisan/logo), berubah mengikuti varian.'
    : ''
  const sinematik = String(opts.audioMode || '').trim() === 'sinematik'
  const adeganPenuh = pembuka + adegan + ' ' + larangan + (referensi ? ' ' + referensi : '')
  if (sinematik) {
    return [
      adeganPenuh,
      'AUDIO SINEMATIK: tidak ada ucapan, voiceover, dialog, atau kata apa pun di seluruh video. Hanya musik latar sinematik instrumental yang elegan dan suara alami tangan menyentuh produk/bahan, mengalir dari awal sampai akhir.',
    ].join('\n')
  }
  // Voiceover lock TEPAT sesudah pembuka visual tangan-saja, sebelum
  // detail adegan: bukti live 25 Des 2026 voiceover hilang (audio
  // musik/hening saja) saat blok ucapan ditaruh sesudah adegan penuh.
  return [
    pembuka,
    blokUcapanAffiliate({ script: opts.script, cta: opts.cta, durasiDetik: durasi, pov: true })
      + ' Voiceover ini WAJIB terdengar jelas mulai detik 0 sampai CTA selesai; video bisu atau hanya musik/suara alam adalah kegagalan. TANPA MUSIK: tidak ada musik latar sama sekali, hanya voiceover dan suara alami tangan menyentuh produk yang sangat pelan, supaya voiceover tidak tabrakan dengan musik.',
    adegan + ' ' + larangan + (referensi ? ' ' + referensi : ''),
  ].join('\n')
}


/** Suasana/latar hanger dari catatan karakter: bisa gonta-ganti
 *  (rooftop/kafe/jalan kota/studio/pantai/mall/taman/ruangan);
 *  tanpa sebutan suasana tetap ruangan terang polos. */
export function latarHangerAffiliate(catatan?: string | null, seed?: number): string {
  const c = String(catatan || '').toLowerCase()
  if (/rooftop|teras atas/.test(c)) return 'teras rooftop kota berlatar skyline'
  if (/kafe|cafe|kedai kopi/.test(c)) return 'kafe terang yang hangat'
  if (/jalan kota|trotoar|jalanan/.test(c)) return 'trotoar jalan kota yang terang'
  if (/studio foto|studio/.test(c)) return 'studio foto terang berlatar polos'
  if (/pantai/.test(c)) return 'pantai berpasir terang'
  if (/mall|mal\b/.test(c)) return 'dalam mall terang'
  if (/taman/.test(c)) return 'taman hijau terang'
  // Tanpa suasana pilihan: latar berotasi per seed (12 latar) supaya
  // 10 generate hanger background-nya beda semua.
  return Math.abs(Math.floor(seed || 0)) % LATAR_NATURAL_VARIAN.length === 0 ? 'ruangan terang polos' : LATAR_NATURAL_VARIAN[Math.abs(Math.floor(seed || 0)) % LATAR_NATURAL_VARIAN.length]
}

export function susunPromptBerorangAffiliate(opts: {
  videoPrompt: string
  script: string
  cta?: string
  durationSeconds?: number
  namaProduk: string
  deskripsiProduk?: string
  catatanKarakter?: string
  /** Preset outfit satuan (sudah dikosongkan pemanggil saat pamer varian). */
  outfit?: string
  adaKarakter: boolean
  adaProduk: boolean
  /** Jumlah foto produk referensi yang benar-benar dikirim (>1 = urut
   *  varian warna/tipe; prompt menyebut pemetaannya secara eksplisit). */
  jumlahFotoProduk?: number
  /** Foto produk digabung jadi satu gambar grid berdampingan sebelum
   *  dikirim (batas upstream sesi cookie: maks 2 media per job — audit
   *  live 24 Des 2026: 3–4 media gagal render instan, 1–2 sukses). */
  fotoProdukDigabung?: boolean
  /** Media produk berupa SATU gambar storyboard panel-panel varian
   *  (upload pengguna, kiri→kanan urut varian) — diutamakan atas foto
   *  produk satuan/grid bila diisi. */
  fotoStoryboard?: boolean
  berjalan?: boolean
  /** Geser rotasi latar per varian (mis. ID varian): tanpa ini semua video
   *  memakai urutan latar yang sama persis (keluhan pengguna 24 Des 2026:
   *  generate 5 video gaya berjalan, background-nya sama semua). */
  latarSeed?: number
  /** Gaya pegang hanger: varian diangkat di hanger, outfit presenter tetap. */
  hanger?: boolean
  varianProduk?: string[]
}): string {
  const varianSemua = parseVarianProdukAffiliate(opts.varianProduk)
  const berjalan = !!opts.berjalan
  const hanger = !!opts.hanger
  const d = Number(opts.durationSeconds)
  const durasi = Number.isFinite(d) && d > 0 ? d : 15
  // Kutipan di script/CTA hanya dibuang tanda kutipnya (isinya dialog);
  // kutipan di catatan/outfit/video_prompt dibuang seluruhnya di bawah.
  const scriptRapi = String(opts.script || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  const ctaRapi = String(opts.cta || '').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim()
  // Hanya varian efektif per durasi yang tampil/disebut; sisanya tidak
  // dijanjikan (script mengungkapkannya jujur lewat rapikanNarasi).
  const varian = varianSemua.length >= 2
    ? varianEfektifAffiliate(varianSemua, durasi, hitungKataAffiliate(ctaRapi) || undefined).efektif
    : varianSemua
  const pamerVarian = varian.length >= 2
  const segmen = pamerVarian ? segmenVarianAffiliate(varian, durasi) : []
  const outfit = bersihkanKutipanAffiliate(opts.outfit)
  const dialog = [scriptRapi && ctaRapi && !/[.!?…]$/.test(scriptRapi) ? `${scriptRapi}.` : scriptRapi, ctaRapi]
    .filter(Boolean).join(' ')

  if (hanger) {
    // Prompt PENDEK visual-dulu (audit live 25 Des 2026: prompt hanger
    // berlapis panjang membuat model memakai varian / rak pakaian /
    // hanger hilang; pola pendek satu adegan terbukti valid di POV).
    const pria = !opts.adaKarakter && karakterPriaAffiliate(opts.catatanKarakter)
    const wanita = !opts.adaKarakter && karakterWanitaAffiliate(opts.catatanKarakter)
    const orang = opts.adaKarakter
      ? 'Orang yang sama persis seperti di foto referensi pertama'
      : pria ? 'Seorang presenter pria Indonesia'
        : wanita ? 'Seorang presenter wanita Indonesia' : 'Seorang presenter Indonesia'
    const pakaianPresenter = outfit
      ? `pakaian presenter sendiri ${potongRingkas(outfit, 120)} tetap sama persis sepanjang video`
      : 'memakai kaos hitam polos tetap sepanjang video'
    const daftar = varian.length
      ? varian.map((v) => `${v} (${ciriSingkatVarianId(v)})`).join(', lalu ')
      : 'produk ini'
    // Timing eksplisit sama lama (audit live: mint solo kependekan,
    // penutup kepanjangan): 80% awal dibagi rata per varian solo,
    // 20% terakhir penutup dua hanger. 15 dtk 3 varian = 0-4/4-8/8-12,
    // dua hanger 12-15.
    const tutupMulai = Math.round(durasi * 0.8 * 10) / 10
    const jadwal = varian.map((v, i) => {
      const mulai = Math.round((tutupMulai * i / varian.length) * 10) / 10
      const selesai = i === varian.length - 1 ? tutupMulai : Math.round((tutupMulai * (i + 1) / varian.length) * 10) / 10
      return `detik ${formatDetikId(mulai)}-${formatDetikId(selesai)} hanya ${v} (${ciriSingkatVarianId(v)})`
    }).join(', ')
    const urutan = varian.length >= 2
      ? `Frame pertama sudah adegan ini (bukan foto referensi), tangannya memegang kait hanger kayu di samping badannya, bergantian satu per satu tepat jadwal: ${jadwal}. Hanya satu hanger terlihat sebelum penutup. Detik ${formatDetikId(tutupMulai)}-${formatDetikId(durasi)} penutup: tepat dua hanger sekaligus, satu di tangan kiri dan satu di tangan kanan: di kiri ${varian[varian.length - 2]}, di kanan ${varian[varian.length - 1]}, keduanya tetap terangkat kiri-kanan sampai frame terakhir, tidak diturunkan, tidak ada hanger ketiga.`
      : `Dari frame pertama sampai frame terakhir ia memegang hanger kayu berisi ${daftar} di samping badannya.`
    const catatan = catatanKarakterAmanAffiliate(opts.catatanKarakter, opts.adaKarakter)
    const pemetaan = (opts.jumlahFotoProduk || 0) > 1 && pamerVarian
      ? ` Foto produk berurutan sesuai varian: ${varian.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['pertama', 'kedua', 'ketiga'][i] || `ke-${i + 1}`} ${v}`).join(', ')}.`
      : ''
    const referensiHanger = opts.adaProduk
      ? ` Pakaian di hanger sama persis seperti foto referensi ${opts.adaKarakter ? 'kedua' : 'produk itu'}; abaikan semua teks, logo, dan label di gambar referensi, jangan diucapkan atau ditampilkan.${pemetaan}`
      : pemetaan
    const ucapanHanger = dialog
      ? `Presenter berbicara ke kamera suara jernih tanpa gema, lip sync jelas, bibir bergerak sinkron persis dengan suaranya, berkata persis dalam Bahasa Indonesia hanya kata-kata ini tanpa sapaan/kata tambahan/bunyi karangan: "${dialog}" Selesai berbicara mulut tertutup, hening sampai akhir.`
      : 'Presenter tidak berbicara, mulut tertutup sepanjang video.'
    return [
      `Video vertikal 9:16 selama ${formatDetikId(durasi)} detik, satu klip utuh. ${orang} berjalan santai ke arah kamera di ${latarHangerAffiliate(opts.catatanKarakter, opts.latarSeed)}, full body kepala sampai sepatu utuh di dalam frame, langkah kaki terlihat, memakai sepatu, wajah/mulut jelas, ${pakaianPresenter}.`,
      `${urutan} Pakaian tergantung longgar proporsional sebatas pinggul, lengan kosong, kait hanger menyambung jelas digenggam tangan, tidak dipakai presenter, tidak disampirkan di lengan, tanpa rak/stand pakaian.`,
      catatan ? `Catatan karakter: ${potongRingkas(catatan, 160)}${opts.adaKarakter ? ' (gender mengikuti foto)' : ''}.` : '',
      ucapanHanger + referensiHanger,
      'Satu orang, tanpa teks/subtitle/logo/watermark/grid/panel/storyboard/kolase. Tanpa glitch/morph, anatomi normal, gerakan halus. ' + desainVisualAffiliate(opts.latarSeed) + '.',
    ].filter(Boolean).join(' ')
  }

  // PATOKAN UTAMA: foto referensi. Bila foto karakter ada, subjek SELALU
  // "orang yang sama persis seperti di foto referensi pertama" — laki-laki
  // dari foto tetap pria, wanita dari foto tetap wanita (aturan pemilik,
  // 24 Des 2026; sebelumnya hardcoded "wanita" membuat karakter laki-laki
  // berubah jadi wanita). Catatan karakter hanya menentukan gender bila
  // TIDAK ada foto; tanpa keduanya default lama (wanita) dipertahankan.
  const priaDariCatatan = !opts.adaKarakter && karakterPriaAffiliate(opts.catatanKarakter)
  const wanitaDariCatatan = !opts.adaKarakter && karakterWanitaAffiliate(opts.catatanKarakter)
  const subjek = opts.adaKarakter
    ? 'Orang yang sama persis seperti di foto referensi pertama'
    : priaDariCatatan
      ? 'Seorang pria Indonesia'
      : 'Seorang wanita Indonesia'
  // Hanger: subjeknya orang di foto bila ada foto (bukan presenter
  // generik); tanpa foto gender mengikuti catatan (termasuk negasi).
  const subjekHanger = opts.adaKarakter
    ? 'Orang yang sama persis seperti di foto referensi pertama menjadi presenter yang'
    : priaDariCatatan
      ? 'Seorang presenter pria Indonesia'
      : wanitaDariCatatan
        ? 'Seorang presenter wanita Indonesia'
        : 'Seorang presenter Indonesia'
  const latarSeedIdx = Math.abs(Math.floor(opts.latarSeed || 0)) % LATAR_NATURAL_VARIAN.length

  const pembuka = `Video vertikal 9:16 selama ${formatDetikId(durasi)} detik, satu klip utuh. `
    + (hanger
      ? `${subjekHanger} berjalan santai ke arah kamera di ruangan terang polos sambil berbicara. Dari frame pertama sampai akhir tangannya selalu memegang hanger kayu berisi pakaian varian di samping badannya, pakaian itu tergantung longgar dengan lengan kosong, tidak dipakai, tidak disampirkan di lengan, dan tidak ada rak pakaian. Presenter memakai kaos hitam polos tetap sepanjang video. Kamera full body, langkah kaki terlihat. `
      : berjalan
      // Konsep contoh video user 25 Des 2026: pamer varian berjalan
      // multi-scene natural di teras rooftop — banyak angle (depan,
      // samping profil, tiga perempat), kamera tracking/panning
      // mengikuti langkah, gestur mempersembahkan pakaian, bukan
      // hanya berjalan lurus menghadap kamera satu angle.
      ? `${subjek} berjalan santai natural di teras rooftop modern berlatar skyline kota sambil berbicara ke kamera, banyak scene, angle berganti depan/samping profil/tiga perempat — tidak pernah hanya dari depan. Kamera tracking/panning mengikuti langkahnya, medium shot pinggang-lutut ke atas, wajah besar jelas, pakaian terbaca jelas dari depan dan samping, gestur natural mempersembahkan pakaiannya. `
      : `${subjek} berbicara langsung ke kamera, wajahnya besar dan jelas, produk ditunjukkan di samping wajahnya tanpa menutupi mulut. `)

  let adegan: string
  // Baris dialog ber-timestamp pola Dracin (terbukti persis): satu-satunya
  // teks ucapan di prompt, terpisah dari adegan visual.
  const barisDialog: string[] = []
  if (hanger) {
    // Contoh video Citra: angkat varian di hanger kayu ke depan dada,
    // tukar hanger per varian, terakhir pegang DUA hanger kiri-kanan
    // membandingkan sambil CTA. Beat = tiap varian satu fase + satu
    // fase pembanding terakhir; dialog ditempel per beat seperti fase
    // outfit model berjalan supaya diucapkan persis tanpa berulang.
    const kataCtaHanger = ctaRapi ? ctaRapi.split(/\s+/).filter(Boolean).length : 0
    const outfitPresenter = outfit
      ? `Pakaian presenter sendiri ${potongRingkas(outfit, 200)} dan tetap sama persis sepanjang video. `
      : ''
    if (pamerVarian) {
      // Beat varian satuan berbagi 70% pertama, pembanding dua hanger
      // menutup 30% terakhir. Bukti live 25 Des 2026 (Rivilla): jatah
      // satuan 60%/3 = 3 dtk membuat varian terakhir (mint) tidak tampil
      // tunggal jelas sebelum dua hanger; 70%/3 = 3,5 dtk satuan +
      // 4,5 dtk pembanding @15 dtk memberi tiap varian beat tunggal
      // penuh, pembanding tetap lebih panjang dari beat satuan.
      const batasFinal = Math.round(durasi * 0.7 * 10) / 10
      const detikPerVarian = batasFinal / varian.length
      const beat = Array.from({ length: varian.length + 1 }, (_, i) => ({
        varian: `beat-${i + 1}`,
        mulai: i < varian.length ? Math.round(detikPerVarian * i * 10) / 10 : batasFinal,
        selesai: i < varian.length ? Math.round(detikPerVarian * (i + 1) * 10) / 10 : durasi,
      }))
      const potongan = dialog ? bagiDialogPerFaseAffiliate(dialog, beat.length, kataCtaHanger, varian, { durasiDetik: durasi, seed: opts.latarSeed, totalVarian: varianSemua.length }) : []
      const fase = beat.map((sg, i) => {
        if (potongan[i]) barisDialog.push(`${formatDetikId(sg.mulai)}–${formatDetikId(sg.selesai)} dtk: presenter berkata: "${potongan[i]}"`)
        if (i < varian.length) {
          const pakaian = `${varian[i]} (${ciriSingkatVarianId(varian[i])}) di hanger kayu`
          return i === 0
            ? `FRAME PERTAMA detik 0 hanger sudah terangkat penuh (bukan baru muncul, bukan pakaian dilipat/disampirkan di lengan): dari detik 0 sampai ${formatDetikId(sg.selesai)}, sambil berjalan santai langkah kaki terlihat ia memegang ${pakaian} dengan KEDUA tangan di foreground dekat kamera, satu tangan di kait hanger dan satu tangan di ujung bawah pakaian — satu-satunya hanger di frame, kait hanger terlihat di tangannya, pakaian tergantung longgar dengan lengan kosong menjuntai dan jarak jelas dari tubuhnya, besar terbaca warna/tipenya, tidak menutupi wajah/mulut.`
            : `Tepat di detik ke-${formatDetikId(sg.mulai)}, tanpa berhenti berjalan dan berbicara, ia menurunkan hanger sebelumnya dan menukar dengan ${pakaian} yang ia pegang TUNGGAL dengan kedua tangan di foreground dekat kamera${i === varian.length - 1 ? ', varian terakhir ini WAJIB tampil tunggal dulu satu fase penuh sebelum dua hanger penutup' : ''}, besar terbaca, kait hanger terlihat di tangannya, lengan pakaian kosong menjuntai, tidak menutupi wajah/mulut.`
        }
        const kiri = varian[varian.length - 2]
        const kanan = varian[varian.length - 1]
        return `Tepat di detik ke-${formatDetikId(sg.mulai)}, sambil berjalan pelan lalu berhenti di spot terakhir, tanpa berhenti berbicara, ia memegang TEPAT dua hanger kayu sekaligus, satu di tangan kiri dan satu di tangan kanan, setinggi dada untuk membandingkan: di kiri ${kiri} (${ciriSingkatVarianId(kiri)}), di kanan ${kanan} (${ciriSingkatVarianId(kanan)}), wajah di tengah, keduanya besar terbaca; kedua hanger tetap terangkat kiri-kanan sampai frame terakhir, tidak diturunkan, tidak hilang, tangan tidak kosong di penutup; tidak ada hanger ketiga/pakaian lain.`
      }).join(' ')
      adegan = outfitPresenter + fase
        + ' Wajah, rambut, tubuh, dan aksesori dari foto referensi (kacamata hitam/biasa bila ada, tidak pernah hilang) dan outfit presenter tetap sama; presenter TIDAK PERNAH memakai pakaian varian yang di hanger; pakaian lain apa pun tidak boleh muncul sama sekali. tiap varian termasuk varian terakhir WAJIB diangkat TUNGGAL di satu hanger dulu satu fase penuh sebelum dua hanger penutup.'
    } else {
      const item = varian[0]
        ? `${varian[0]} (${ciriSingkatVarianId(varian[0])})`
        : 'produk ini'
      if (dialog) barisDialog.push(`0–${formatDetikId(durasi)} dtk: presenter berkata: "${dialog}"`)
      adegan = outfitPresenter
        + `Sepanjang video ia berjalan santai sambil memegang ${item} di hanger kayu dengan kedua tangan di foreground dekat kamera, pakaian besar terbaca warna/tipenya, tidak menutupi wajah/mulut.`
        + ' Wajah, rambut, tubuh, dan pakaian presenter sendiri tetap sama persis sepanjang video.'
    }
  } else if (pamerVarian) {
    // Ucapan ditempel per fase outfit: potongan dialog persis disebut
    // saat pakaian itu dipakai, CTA utuh menutup fase terakhir.
    const kataCta = ctaRapi ? ctaRapi.split(/\s+/).filter(Boolean).length : 0
    const potongan = dialog ? bagiDialogPerFaseAffiliate(dialog, segmen.length, kataCta, varian, { durasiDetik: durasi, seed: opts.latarSeed, totalVarian: varianSemua.length }) : []
    // Berjalan multi-scene: tiap fase varian = dua shot angle berbeda
    // (depan/samping/tiga perempat) di sudut rooftop yang berbeda,
    // dialog fase mengalir melewati potongan shot. Pakaian sama dalam
    // satu fase, berganti tepat di batas fase berikutnya.
    // 12 sudut rooftop: 10 generate berjalan background beda semua.
    const SUDUT_ROOFTOP = [
      'tepi railing rooftop dengan skyline kota senja',
      'koridor kaca gedung dengan lampu dinding hangat',
      'area lounge rooftop dengan lampu gantung malam',
      'teras kayu rooftop dengan pemandangan kota',
      'sudut rooftop dekat jendela kaca besar',
      'area duduk rooftop berlampu hangat',
      'taman rooftop hijau dengan lampu taman',
      'dek kolam rooftop biru jernih siang hari',
      'pergola rooftop putih cahaya pagi',
      'bar rooftop marmer gelap lampu neon lembut',
      'teras rooftop terakota cahaya sore',
      'balkon rooftop navy pemandangan malam kota',
    ]
    const SHOT_BERJALAN: Array<[string, string]> = [
      ['shot depan tracking mundur: berjalan mendekati kamera, gestur tangan terbuka mempersembahkan pakaiannya',
       'shot samping profil tracking sejajar: berjalan melewati kamera, detail samping pakaian jelas, wajah menoleh sedikit ke kamera, mulut terlihat'],
      ['shot tiga perempat: berjalan diagonal mendekati kamera, tangan menyentuh kerah/dada pakaiannya',
       'shot samping profil arah berlawanan, kamera panning: berjalan melewati kamera, potongan samping pakaian jelas, menoleh ke kamera'],
      ['shot depan dekat: berjalan mendekati kamera sambil menunjuk pakaiannya',
       'shot tiga perempat samping: berjalan melewati kamera sambil merapikan lengan pakaian, lalu menoleh ke kamera'],
    ]
    const fase = segmen.map((sg, i) => {
      const pakaian = `pakaiannya ${sg.varian} (${ciriSingkatVarianId(sg.varian)})`
      const geserLatar = Math.abs(Math.floor(opts.latarSeed || 0)) % LATAR_NATURAL_VARIAN.length
      const latar = LATAR_NATURAL_VARIAN[(i * 3 + geserLatar) % LATAR_NATURAL_VARIAN.length]
      if (potongan[i]) barisDialog.push(`${formatDetikId(sg.mulai)}–${formatDetikId(sg.selesai)} dtk: presenter berkata: "${potongan[i]}"`)
      if (berjalan) {
        const tengah = Math.round(((sg.mulai + sg.selesai) / 2) * 10) / 10
        const [shotA, shotB] = SHOT_BERJALAN[(i + geserLatar) % SHOT_BERJALAN.length]
        const sudutA = SUDUT_ROOFTOP[(i * 2 + geserLatar) % SUDUT_ROOFTOP.length]
        const sudutB = SUDUT_ROOFTOP[(i * 2 + 1 + geserLatar) % SUDUT_ROOFTOP.length]
        const awal = i === 0
          ? `Dari detik 0 sampai ${formatDetikId(tengah)}, ${pakaian}`
          : `Tepat di detik ke-${formatDetikId(sg.mulai)}, tanpa berhenti berjalan dan berbicara, ${pakaian.replace(/^pakaiannya/, 'pakaiannya berubah menjadi')}`
        return `${awal}: ${shotA} di ${sudutA}. Tepat di detik ke-${formatDetikId(tengah)} potong ke ${shotB} di ${sudutB}, pakaian tetap sama persis, dialog berlanjut tanpa putus.`
      }
      if (i === 0) {
        return `Dari detik 0 sampai ${formatDetikId(sg.selesai)}, ${pakaian} dengan latar ${latar}.`
      }
      return `Tepat di detik ke-${formatDetikId(sg.mulai)}, tanpa berhenti berbicara, ${pakaian.replace(/^pakaiannya/, 'pakaiannya berubah mulus menjadi')} dan latarnya berubah total menjadi ${latar} (lokasi benar-benar berbeda, latar sebelumnya hilang sepenuhnya, tanpa papan tulisan, logo, atau teks apa pun di latar).`
    }).join(' ')
    adegan = fase
      + ' Wajah, rambut, tubuh, dan aksesori dari foto referensi (kacamata hitam/biasa/topi bila ada) sama persis tiap frame, tidak pernah hilang; hanya pakaian/latar berubah, tidak ada pakaian lain di luar yang disebut itu, pakaian lain apa pun tidak boleh muncul sama sekali; '
      + (berjalan
        ? 'Banyak scene satu kompleks rooftop, angle berganti tiap shot, tidak pernah membelakangi kamera, mulut selalu terlihat, tanpa tulisan/logo di latar.'
        : 'Tiap fase lokasi latarnya benar-benar berbeda dari fase lain, latar melompat kategori tiap fase.')
  } else if (outfit) {
    adegan = `Ia memakai ${potongRingkas(outfit, 200)} sepanjang video, pakaiannya tidak berubah.`
  } else {
    adegan = 'Pakaiannya tetap sama sepanjang video, tidak berubah.'
      + (opts.latarSeed ? ` Latarnya ${LATAR_NATURAL_VARIAN[latarSeedIdx]}.` : '')
  }

  const referensi = [
    opts.adaKarakter ? `Wajah dan rambutnya sama persis seperti foto referensi pertama, orangnya sama persis, tidak berubah (aksesori/kacamata tetap; dark sunglasses or eyeglasses if present in the photo, worn in every frame and never removed)${hanger ? ', pakaian presenter sendiri tetap sama seperti di foto itu dan pakaian di hanger mengikuti varian yang disebut di atas' : pamerVarian ? ', pakaian mengikuti perubahan di atas' : !outfit ? ', termasuk pakaiannya' : ''}.` : '',
    catatanKarakterAmanAffiliate(opts.catatanKarakter, opts.adaKarakter)
      ? `Catatan karakter: ${potongRingkas(catatanKarakterAmanAffiliate(opts.catatanKarakter, opts.adaKarakter), 160)}${opts.adaKarakter ? ' (gender mengikuti foto)' : ''}.`
      : '',
    opts.adaProduk
      ? `${hanger ? 'Pakaian di hanger' : 'Produknya'} sama persis seperti foto referensi ${opts.adaKarakter ? 'kedua' : 'produk itu'} (bentuk/warna, polos tanpa tulisan/logo)${pamerVarian ? ', berubah mengikuti varian' : ''}.`
      : '',
    (opts.jumlahFotoProduk || 0) > 1 && pamerVarian
      ? `${opts.fotoStoryboard ? 'Foto storyboard produk adalah satu gambar berisi panel-panel varian berjajar kiri ke kanan' : opts.fotoProdukDigabung ? 'Foto-foto produk referensi digabung berdampingan dalam satu gambar grid (kiri ke kanan sesuai urutan varian' : 'Foto produk referensi dikirim berurutan sesuai varian'}: ${varian.slice(0, opts.jumlahFotoProduk).map((v, i) => `${['pertama', 'kedua', 'ketiga'][i] || `ke-${i + 1}`} ${v}`).join(', ')}${opts.fotoProdukDigabung && !opts.fotoStoryboard ? ')' : ''}; tampilkan tiap pakaian persis panel/fotonya.`
      : '',
    varianSemua.length > varian.length ? `Hanya ${varian.length} dari ${varianSemua.length} varian yang tampil: ${varian.join(', ')}.` : '',
    !pamerVarian && !hanger && opts.videoPrompt.trim()
      ? `Adegannya: ${potongRingkas(bersihkanKutipanAffiliate(opts.videoPrompt), 220)}`
      : '',
  ].filter(Boolean).join(' ')

  if (dialog && !barisDialog.length) {
    barisDialog.push(`0–${formatDetikId(durasi)} dtk: presenter berkata: "${dialog}"`)
  }
  // Timestamp rapat: baris dialog terakhir selesai di deadline ucapan
  // (durasi-1), bukan mepet frame terakhir — CTA utuh sebelum akhir.
  if (barisDialog.length) {
    const dl = deadlineUcapanAffiliate(durasi)
    barisDialog[barisDialog.length - 1] = barisDialog[barisDialog.length - 1]
      .replace(/^(\d+(?:,\d+)?)–(\d+(?:,\d+)?) dtk:/, (_m, a, b) =>
        `${a}–${formatDetikId(Math.min(parseFloat(String(b).replace(',', '.')), dl))} dtk:`)
  }
  // Pola Dracin yang dialognya lebih patuh: blok DIALOGUE berlabel
  // Inggris + SPEAKER RULE + AUDIO + NEGATIVE PROMPT. Satu-satunya teks
  // dalam tanda kutip di seluruh prompt adalah baris dialog ini —
  // kata terlarang (sapaan) TIDAK ditulis dalam kutip karena model
  // bisa mengucapkannya (bukti live Rivilla: dialog diabaikan, mulai
  // sapaan generik, CTA hilang).
  const ucapan = !dialog
    ? 'DIALOGUE: none. Mouth closed. No voices.'
    : 'DIALOGUE — native Omni Flash 1.2 speech, spoken by the presenter on camera, NO text-to-speech, NO narrator (spoken language: Indonesian / Bahasa Indonesia). Say exactly these lines and nothing more: the DIALOGUE LOCK lines at the top, exactly, in order and timing. '
      + 'The FIRST spoken word at second 0 is the first word of the dialogue (the hook); no greeting, no introduction, no extra word before it; no brand/product description between lines. Do not improvise, paraphrase, add, remove, or repeat any word; no English speech. SPEAKER RULE: only the presenter speaks; the presenter\'s lips move in lip-sync with the presenter\'s own voice; never mention any brand name or product description. '
      + `Pace: natural Indonesian speech about 1.8 words per second, lips lip-sync own voice, ALL speech finished by second ${formatDetikId(deadlineUcapanAffiliate(durasi))}; final CTA intact; after that deadline the presenter stops speaking, closes the mouth, and holds the final pose in silence until the video ends. `
      // CTA tidak dikutip ulang di sini: kutipan ganda membuat model
      // mengucapkan CTA dua kali / mengarang bunyi di ekor (audit
      // live 25 Des 2026: kata anomali seperti bahasa planet di akhir
      // gaya pamer varian & hanger, padahal durasi pas).
      + (ctaRapi ? 'FINAL SENTENCE LOCK: last sentence = the CTA in the final dialogue line, exact, never repeated. ' : '')
      + 'ANTI-GIBBERISH: only real Indonesian words from the dialogue, clearly pronounced — no invented syllables, mumbling, humming, filler sounds, or extra word after the CTA. Line ended early = mouth closed, complete silence until the next line; never fill remaining time with sound. '
      + 'Voice foreground, music quiet. NEGATIVE PROMPT (strict): improvised dialogue, greeting, repeated words, gibberish, mumbling, humming, filler, narrator, singing, text/subtitles/logos/watermarks, extra people, grid/storyboard/collage, glitch/morph, extra fingers, flicker.' 
  const penutup = 'Satu orang, suaranya jelas di depan, jernih tanpa gema, tanpa teks, subtitle, logo, atau watermark di dalam video. Satu adegan penuh, bukan grid/panel/storyboard/kolase. Tanpa glitch/morph. ' + desainVisualAffiliate(opts.latarSeed) + '.'

  const kunciBahasa = 'SPOKEN LANGUAGE LOCK: all speech Bahasa Indonesia natural. SILENT VISUAL REFERENCES ONLY: reference images are only for face/garment shape/color; Ignore ALL text, logos, labels, brand names, letters, and numbers inside any reference image, never say or show them; abaikan semua teks, logo, label, merek, huruf, dan angka di gambar itu. Labels outside dialogue are visual, never read aloud.'
    + (dialog ? `\nDIALOGUE LOCK (the ONLY words spoken, word for word; each line at its time, then silence until the next):\n${barisDialog.join('\n')}` : '')
  const kunciAkhir = dialog ? 'FINAL DIALOGUE LOCK: only the dialogue lines above, exact order/timing, nothing else. No greeting before the first word, no brand name, no product description, no extra or repeated word.' : ''
  return [kunciBahasa, pembuka + adegan, referensi, ucapan + ' ' + penutup, kunciAkhir]
    .filter(Boolean).join('\n\n')
}
