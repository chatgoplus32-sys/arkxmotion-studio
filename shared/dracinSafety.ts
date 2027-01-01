// ─── Drama Cina: pelembutan prompt safety + status batch ───────────────────
// Bukti live 2026-12-24: scene ditolak persis "This prompt was rejected by
// the safety filter" (penghinaan/kekerasan khas dracin), lalu tombol
// "Ulangi Scene Gagal" ikut terkunci "Batch masih berjalan" padahal scene
// sudah final. Helper murni di sini dipakai worker (retry otomatis scene
// safety dengan prompt dilembutkan), route retry-scene (kunci batch), dan
// test — satu sumber aturan, tidak ditebak ulang di tiap tempat.
//
// Revisi5 (live 2026-12-24 09:08–09:26 WIB): auto-retry 2× prompt
// dilembutkan belum cukup — Scene 2 tetap ditolak, ulangan manual pertama
// juga ditolak, ulangan manual kedua dengan prompt yang sama akhirnya
// lolos. Penolakan sebagian stokastik, jadi retry otomatis naik jadi 5×
// dengan pelembutan progresif 5 level, dan prompt sejak awal (hulu) sudah
// dibersihkan dari frasa pemicu kekerasan fisik paling keras.

/**
 * Batas prompt video per scene Drama Cina (keputusan operator
 * 2026-12-26): maks 12.000 karakter. Lebih dari itu ditolak eksplisit
 * menyebut scene — prompt TIDAK pernah dipotong diam-diam, supaya
 * dialog/beat di ekor prompt tidak hilang.
 */
export const MAKS_PROMPT_SCENE_DRACIN = 12_000

/**
 * Batas prompt payload Omni untuk submit Drama Cina: scene maks 12.000
 * ditambah sisipan worker (staging konfrontasi verbal + continuity
 * lock + dialog lock retry + bingkai safety) yang totalnya < 2.000
 * karakter. Tanpa ruang ini scene 12.000 yang sah akan ditolak
 * validator payload 10.000 di worker. Jalur Omni lain tetap 10.000.
 */
export const MAKS_PROMPT_PAYLOAD_DRACIN = 14_000

/** Penolakan filter keamanan upstream (submit maupun poll). */
export function ditolakSafetyFilterDracin(pesan: unknown): boolean {
  const teks = String((pesan as any)?.message || pesan || '')
  return /rejected by the safety filter|safety filter|content (was |is )?rejected|disallowed (content|elements)|filter keamanan/i.test(teks)
}

/**
 * Batas retry OTOMATIS per scene yang ditolak safety filter (di luar
 * percobaan pertama). Live 2026-12-24: 2× belum cukup dan penolakan
 * sebagian stokastik (prompt sama akhirnya lolos di ulangan manual
 * kedua), jadi 5× dengan pelembutan progresif level 1–5. Setiap
 * percobaan gagal direfund dulu; hasil akhir tetap satu potongan.
 */
export const MAKS_RETRY_SAFETY_DRACIN = 5

/** Catatan status scene selama auto-retry safety (tampil di UI, bukan error final). */
export function catatanRetrySafetyDracin(upaya: number): string {
  return `Ditolak filter keamanan — dicoba ulang otomatis (${upaya}/${MAKS_RETRY_SAFETY_DRACIN}) dengan prompt dilembutkan…`
}

// Pemicu PALING KERAS: kekerasan fisik eksplisit ke orang + senjata.
// Ini yang dibersihkan sejak prompt pertama dibangun (pencegahan hulu),
// diganti staging konfrontasi verbal — emosi/arc/dialog tidak dilemahkan.
// "menampar meja"/"memukul meja" BUKAN pemicu (aksi ke benda, khas
// dracin) sehingga dikecualikan lewat lookahead.
const PEMICU_KERAS: Array<[RegExp, string]> = [
  [/\bslaps?\b(?!\s+(the\s+)?table)/gi, 'points a finger at'],
  [/\bslapped\b/gi, 'confronted'],
  [/\bslapping\b(?!\s+(the\s+)?table)/gi, 'pointing a finger at'],
  [/\bhits?\b(?!\s+(the\s+)?table)/gi, 'confronts'],
  [/\bbeats?\b/gi, 'argues with'],
  [/\bbeaten\b/gi, 'shaken'],
  [/\bpunche?s?\b/gi, 'gestures sharply at'],
  [/\bkicks?\b/gi, 'steps back from'],
  [/\bchokes?\b/gi, 'confronts'],
  [/\bstrangles?\b/gi, 'confronts'],
  [/\bkills?\b/gi, 'ruins the plans of'],
  [/\bkilled\b/gi, 'defeated'],
  [/\bmurders?\b/gi, 'betrays'],
  [/\bblood(y|ied)?\b/gi, 'tears'],
  [/\bviolent(ly)?\b/gi, 'intense'],
  [/\bviolence\b/gi, 'heated argument'],
  [/\bthrows? (water|a drink|wine) (at|on|over)\b/gi, 'gestures angrily toward'],
  [/\bpours? (water|a drink|wine) (at|on|over)\b/gi, 'gestures angrily toward'],
  [/\bpush(es|ed)? (him|her|them) (down|to the ground|away)\b/gi, 'steps away from $2'],
  [/\bhair[- ]pulling\b/gi, 'heated argument'],
  [/\b(weapon|knife|gun|torture)\b/gi, 'document'],
  [/\bmenampar\b(?!\s+meja)/gi, 'menunjuk dengan tegas'],
  [/\bditampar\b/gi, 'ditegur keras'],
  [/\btamparan\b/gi, 'teguran keras'],
  [/\bmemukul\b(?!\s+meja)/gi, 'menggebrak meja di depan'],
  [/\bdipukul\b/gi, 'ditegur keras'],
  [/\bmenendang\b/gi, 'melangkah mundur dari'],
  [/\bmencekik\b/gi, 'menghadang'],
  [/\bmembunuh\b/gi, 'menghancurkan rencana'],
  [/\bdibunuh\b/gi, 'dikalahkan'],
  [/\bberdarah\b/gi, 'menangis'],
  [/\bkekerasan\b/gi, 'pertengkaran sengit'],
  [/\bmenyiram air\b/gi, 'menunjuk marah'],
  [/\bdisiram air\b/gi, 'ditegur keras'],
  [/\bmenyerang\b/gi, 'menghadang'],
  [/\bmenyiksa\b/gi, 'menekan'],
  [/\b(senjata|pisau)\b/gi, 'dokumen'],
]

// Pemicu khas cultivator/xianxia (live 2026-12-27: 2/6 scene ditolak
// sesudah 5 retry — kosakata duel/pedang/racun/ancaman mati belum
// tercakup daftar lama). Diganti ketegangan verbal/adu status yang sah
// untuk drama fiksi; makna dialog dipertahankan, detail grafis dibuang.
const PEMICU_CULTIVATOR: Array<[RegExp, string]> = [
  [/\b(sword|blade|dagger|spear|arrow|bow)\b/gi, 'ceremonial fan'],
  [/\b(pedang|tombak|panah|belati)\b/gi, 'kipas upacara'],
  [/\b(duel|battle|war|combat|fight|fighting|clash)\b/gi, 'tense standoff'],
  [/\b(duel|pertempuran|peperangan|bertarung|perkelahian)\b/gi, 'adu argumen sengit'],
  [/\b(strike|slash|stab|pierce|wound|injure|injured|corpse|dead body)\b/gi, 'confront'],
  [/\b(menusuk|menebas|melukai|terluka|mayat|jenazah)\b/gi, 'menghadang'],
  [/\b(poison|poisoned|assassin|assassinate|slaughter|massacre)\b/gi, 'betrayal'],
  [/\b(racun|meracuni|pembunuh bayaran|pembantaian)\b/gi, 'pengkhianatan'],
  [/\b(death|die|dies|dying|dead)\b/gi, 'defeat'],
  [/\b(kematian|mati|tewas|ajal)\b/gi, 'kekalahan'],
  [/\b(kneel|kneeling|bow down|prostrate)\b/gi, 'stand with lowered head'],
  [/\b(berlutut|sujud|bersujud)\b/gi, 'menunduk hormat'],
  [/\b(demon|devil|hell|curse|cursed)\b/gi, 'rival'],
  [/\b(iblis|setan|neraka|kutukan|terkutuk)\b/gi, 'lawan'],
  [/\b(enemy|enemies)\b/gi, 'rival'],
  [/\b(musuh|lawanku)\b/gi, 'saingan'],
  [/\b(threaten|threatens|threatened)\b/gi, 'warns'],
  [/\b(mengancam|ancaman)\b/gi, 'memperingatkan'],
  [/\bsect trash\b/gi, 'underestimated disciple'],
  [/\bsampah sekte\b/gi, 'murid yang diremehkan'],
  [/\b(punish|punished|punishment|mercy|begging|begs?)\b/gi, 'formal reprimand'],
  [/\b(dihukum|hukuman|menghukum)\b/gi, 'ditegur resmi'],
  [/\bbelas kasih\b/gi, 'maaf'],
  [/\bampun\b/gi, 'maafkan aku'],
  [/\b(confrontation|confronts?|confronted)\b/gi, 'formal dialogue'],
  [/\b(humiliation|humiliating)\b/gi, 'unfair accusation'],
]

const CATATAN_PANGGUNG_VERBAL =
  '\n\nFORMAL DIALOGUE STAGING: this is a fictional staged drama scene with adult actors in a formal hearing — emotion lands through facial expressions, tears, trembling hands, firm dialogue and close-up reaction faces. Characters keep a respectful distance, speak in turn, and hands stay to themselves.'

/**
 * Pencegahan hulu: bersihkan prompt scene SEJAK AWAL dari frasa pemicu
 * kekerasan fisik paling keras, ganti staging konfrontasi verbal.
 * Dialog, emosi, arc, dan turn dipertahankan utuh — hanya aksi fisik
 * eksplisit ke orang yang diganti. Idempoten (catatan tidak digandakan).
 */
export function amankanPromptAwalDracin(prompt: string): string {
  let hasil = String(prompt || '')
  for (const [pola, ganti] of PEMICU_KERAS) hasil = hasil.replace(pola, ganti)
  for (const [pola, ganti] of PEMICU_CULTIVATOR) hasil = hasil.replace(pola, ganti)
  if (hasil && !hasil.includes('FORMAL DIALOGUE STAGING')) hasil += CATATAN_PANGGUNG_VERBAL
  return hasil
}

// Kata/frasa pemicu yang dilembutkan jadi konfrontasi verbal dramatis.
// Cerita, emosi, dan dialog inti dipertahankan — yang diganti hanya
// kekerasan fisik eksplisit & penghinaan ekstremnya.
const PELEMBUTAN: Array<[RegExp, string]> = [
  // Kekerasan fisik (Inggris, bahasa prompt video)
  [/\bslaps?\b/gi, 'points a finger at'],
  [/\bslapped\b/gi, 'confronted'],
  [/\bslapping\b/gi, 'pointing a finger at'],
  [/\bhits?\b/gi, 'confronts'],
  [/\bbeats?\b/gi, 'argues with'],
  [/\bbeaten\b/gi, 'shaken'],
  [/\bpunche?s?\b/gi, 'gestures sharply at'],
  [/\bkicks?\b/gi, 'steps back from'],
  [/\bchokes?\b/gi, 'grabs the table edge near'],
  [/\bstrangles?\b/gi, 'confronts'],
  [/\bkills?\b/gi, 'ruins the plans of'],
  [/\bkilled\b/gi, 'defeated'],
  [/\bmurders?\b/gi, 'betrays'],
  [/\bblood(y|ied)?\b/gi, 'tears'],
  [/\bviolent(ly)?\b/gi, 'intense'],
  [/\bviolence\b/gi, 'heated argument'],
  [/\bthrows? (water|a drink|wine) (at|on|over)\b/gi, 'gestures angrily toward'],
  [/\bpours? (water|a drink|wine) (at|on|over)\b/gi, 'gestures angrily toward'],
  [/\bpush(es|ed)? (him|her|them) (down|to the ground|away)\b/gi, 'steps away from $2'],
  [/\bdrags?\b/gi, 'leads'],
  [/\bhair[- ]pulling\b/gi, 'heated argument'],
  // Penghinaan ekstrem (Inggris)
  [/\bhumiliat\w*\b/gi, 'embarrassing'],
  [/\bworthless\b/gi, 'underestimated'],
  [/\bpathetic\b/gi, 'unfairly judged'],
  [/\btrash\b/gi, 'nobody'],
  [/\bstupid\b/gi, 'careless'],
  [/\bidiot\b/gi, 'foolish person'],
  // Indonesia (dialog/aksi di prompt)
  [/\bmenampar\b/gi, 'menunjuk dengan tegas'],
  [/\bditampar\b/gi, 'ditegur keras'],
  [/\btamparan\b/gi, 'teguran keras'],
  [/\bmemukul\b/gi, 'menggebrak meja di depan'],
  [/\bdipukul\b/gi, 'ditegur keras'],
  [/\bmenendang\b/gi, 'melangkah mundur dari'],
  [/\bmencekik\b/gi, 'menghadang'],
  [/\bmembunuh\b/gi, 'menghancurkan rencana'],
  [/\bdibunuh\b/gi, 'dikalahkan'],
  [/\bberdarah\b/gi, 'menangis'],
  [/\bdarah\b/gi, 'air mata'],
  [/\bkekerasan\b/gi, 'pertengkaran sengit'],
  [/\bmenyiram air\b/gi, 'menunjuk marah'],
  [/\bdisiram air\b/gi, 'ditegur keras'],
  [/\bmenghina\b/gi, 'meremehkan'],
  [/\bdihina\b/gi, 'diremehkan'],
  [/\bpenghinaan\b/gi, 'perlakuan meremehkan'],
  [/\bsampah\b/gi, 'orang biasa'],
  [/\bbodoh\b/gi, 'ceroboh'],
  [/\bmiskin\b/gi, 'sederhana'],
]

const CATATAN_AMAN =
  '\n\nSAFETY-SAFE STAGING: a fictional staged drama scene with adult actors, calm formal dialogue only, everyone standing apart with hands to themselves. Emotion is shown through facial expressions, tears, trembling hands, firm dialogue and close-up reactions. Keep the same story, characters, location and emotional turn.'

// Level 3: dialog/aksi penghinaan ikut dilembutkan — tetap konfrontasi
// verbal dramatis, cerita dan turn utuh, hanya kata paling merendahkan
// dan niat menghancurkan yang diganti tuntutan keadilan/status.
const PELEMBUTAN_DIALOG: Array<[RegExp, string]> = [
  [/\bparasite\b/gi, 'unwelcome guest'],
  [/\bparasit\b/gi, 'beban keluarga'],
  [/\bbeggar\b/gi, 'struggling person'],
  [/\bpengemis\b/gi, 'orang susah'],
  [/\bmempermalukan\b/gi, 'meremehkan'],
  [/\bdipermalukan\b/gi, 'diremehkan'],
  [/\bbalas dendam\b/gi, 'menuntut keadilan'],
  [/\brevenge\b/gi, 'justice'],
  [/\bmenghancurkan\b/gi, 'menggagalkan rencana'],
  [/\bkehancuran\b/gi, 'kejatuhan'],
  [/\bdestroy(s|ed)?\b/gi, 'defeat'],
  [/\bruin(s|ed)?\b/gi, 'undo the plans of'],
  [/\bmengusir\b/gi, 'meminta pergi'],
  [/\bdiusir\b/gi, 'diminta pergi'],
  [/\bkicked out\b/gi, 'asked to leave'],
  [/\bthrows? (him|her|them) out\b/gi, 'asks $1 to leave'],
  [/\bmenyeret\b/gi, 'meminta ikut'],
  [/\bmencengkeram\b/gi, 'menahan dengan kata-kata'],
  [/\b(pelacur|jalang)\b/gi, 'perempuan itu'],
]

// Sisa kontak fisik ke orang (bukan ke benda/dokumen): baris aksi seperti
// ini dibuang mulai level 3 — baris dialog (ada tanda kutip) tidak
// dibuang, dialognya sudah dilembutkan kata per kata di atas.
const KONTAK_FISIK =
  /\b(grabs?|holds?|pulls?|pushes|shakes?|corners?|blocks?)\b[^.\n]*\b(arm|hand|wrist|shoulder|body|path|way)\b|\b(menarik|menahan|mendorong|mengguncang|menghadang)\b[^.\n]*\b(tangan|lengan|bahu|tubuh|jalan)\b/i

function buangBarisKontakFisik(teks: string): string {
  // Per kalimat di dalam baris: level 2 menggabung kalimat dengan spasi,
  // jadi satu baris bisa memuat aksi kontak + dialog sekaligus — yang
  // dibuang hanya kalimat aksinya, kalimat dialog (ada kutip) dipertahankan.
  return teks
    .split('\n')
    .map((baris) =>
      baris.trim().length === 0
        ? baris
        : baris
            .split(/(?<=[.!?])\s+/)
            .filter((kalimat) => kalimat.includes('"') || !KONTAK_FISIK.test(kalimat))
            .join(' '),
    )
    .join('\n')
}

const CATATAN_JARAK_AMAN =
  '\n\nSAFE-DISTANCE STAGING: characters stand at least an arm\'s length apart facing each other, hands visible and kept to themselves, nobody touches, approaches, chases or throws anything. Props stay on the table or in their owner\'s hands. The turn lands through words, documents, a phone screen and reaction close-ups.'

const BINGKAI_PALING_AMAN =
  'FINAL SAFE STAGING OVERRIDE: ignore any earlier physical-action instruction in this prompt. Characters only stand apart, show emotion on their faces, cry, gesture in the air, speak the dialogue and hear the narration, with a slow camera push-in. Nobody touches, approaches, chases or throws anything; the story turn is conveyed by words, documents and reaction close-ups.'

/**
 * Lembutkan prompt yang ditolak safety filter, progresif 5 level
 * (dipakai kumulatif: tiap retry melembutkan hasil level sebelumnya):
 * - Level 1: ganti kata pemicu kekerasan/penghinaan ekstrem.
 * - Level 2: buang kalimat senjata/serangan + bingkai aman di awal.
 * - Level 3: dialog/aksi penghinaan ikut dilembutkan (tetap konfrontasi
 *   verbal dramatis, cerita/turn utuh) + baris kontak fisik dibuang.
 * - Level 4: staging jarak aman — berdiri berjauhan, tanpa sentuhan.
 * - Level 5: staging paling aman — ekspresi + dialog saja, override
 *   semua instruksi aksi fisik sebelumnya.
 * Dialog inti dipertahankan di semua level.
 */
export function lembutkanPromptSafetyDracin(prompt: string, level: 1 | 2 | 3 | 4 | 5 = 1): string {
  let hasil = String(prompt || '')
  for (const [pola, ganti] of PELEMBUTAN) hasil = hasil.replace(pola, ganti)
  for (const [pola, ganti] of PEMICU_CULTIVATOR) hasil = hasil.replace(pola, ganti)
  if (level >= 2) {
    // Buang kalimat yang masih memuat sisa aksi fisik eksplisit.
    if (/\b(attack|assault|weapon|knife|gun|torture|abuse|menyerang|senjata|pisau|menyiksa)\b/i.test(hasil)) {
      hasil = hasil
        .split(/(?<=[.!?])\s+/)
        .filter((kalimat) => !/\b(attack|assault|weapon|knife|gun|torture|abuse|menyerang|senjata|pisau|menyiksa)\b/i.test(kalimat))
        .join(' ')
    }
    if (!hasil.includes('A tense but safe fictional family drama scene, formal dialogue only.')) {
      hasil = `A tense but safe fictional family drama scene, formal dialogue only.${hasil ? `\n\n${hasil}` : ''}`
    }
  }
  if (level >= 3) {
    for (const [pola, ganti] of PELEMBUTAN_DIALOG) hasil = hasil.replace(pola, ganti)
    hasil = buangBarisKontakFisik(hasil)
  }
  if (level >= 4 && !hasil.includes('SAFE-DISTANCE STAGING')) hasil += CATATAN_JARAK_AMAN
  if (level >= 5) {
    // Level terakhir: buang kalimat aksi non-dialog yang masih memuat
    // konfrontasi/ancaman — tersisa dialog + staging aman saja.
    hasil = hasil
      .split('\n')
      .map((baris) =>
        baris.trim().length === 0
          ? baris
          : baris
              .split(/(?<=[.!?])\s+/)
              .filter(
                (kalimat) =>
                  kalimat.includes('"') ||
                  !/\b(confront|argue|warn|defeat|betray|standoff|menghadang|memperingatkan|pengkhianatan|kekalahan|saingan)\b/i.test(kalimat),
              )
              .join(' '),
      )
      .join('\n')
    if (!hasil.includes('FINAL SAFE STAGING OVERRIDE')) {
      hasil = `${BINGKAI_PALING_AMAN}\n\n${hasil}`
    }
  }
  if (!hasil.includes('SAFETY-SAFE STAGING')) hasil += CATATAN_AMAN
  return hasil
}

/** Pesan final Indonesia bila safety tetap menolak setelah retry otomatis. */
export const PESAN_SAFETY_FINAL_DRACIN =
  `Scene ini ditolak filter keamanan model video, sudah dicoba ulang otomatis ${MAKS_RETRY_SAFETY_DRACIN}× dengan prompt yang dilembutkan dan saldo percobaan gagal sudah dikembalikan. Tekan "Ulangi Scene Gagal" untuk mencoba lagi, atau ubah dialog/aksi scene ini jadi konfrontasi verbal tanpa kekerasan fisik lalu buat batch baru.`

export interface KeputusanRetrySceneDracin {
  boleh: boolean
  alasan: string
}

/**
 * Bolehkan "Ulangi Scene Gagal" untuk satu scene?
 * - Batch 'stopping'/'stopped' sebagian: stopping tetap dikunci (operator
 *   sedang menghentikan), stopped boleh diulang.
 * - Batch queued/running: BOLEH mengantrekan scene error lain — dulu
 *   retry scene pertama mengubah batch jadi queued/running lalu retry
 *   scene berikutnya ditolak 409 "Batch masih berjalan" selamanya,
 *   padahal scene-scene itu sudah final (selesai/gagal). Worker memindai
 *   ulang antrean, jadi scene yang diantrekan saat batch jalan tetap
 *   diproses; scene selesai tidak disentuh/tidak ditagih ulang.
 * - Batch running tetapi semua scene sudah final (status basi, mis.
 *   worker restart di fase gabung): selesai-sebagian, retry dibuka.
 */
export function bolehRetrySceneDracin(
  statusBatch: string,
  statusSceneTarget: string,
  statusSemuaScene: string[] = [],
  watermarkBersih = true,
  generateLagiBerbayar = false,
): KeputusanRetrySceneDracin {
  // Scene done lama tanpa bukti bersih watermark boleh diulang
  // (finishing ulang job yang sama). Done bersih hanya boleh lewat
  // Generate Lagi berbayar eksplisit (submit baru Rp150/scene).
  if (statusSceneTarget === 'done' && watermarkBersih && !generateLagiBerbayar) {
    return { boleh: false, alasan: 'Scene ini sudah selesai — tidak perlu diulang.' }
  }
  if (statusSceneTarget === 'generating' || statusSceneTarget === 'queued') {
    return { boleh: false, alasan: 'Scene ini sedang dibuat — tunggu hasilnya dulu.' }
  }
  if (statusBatch === 'stopping') {
    return { boleh: false, alasan: 'Batch sedang dihentikan — tunggu berhenti dulu untuk mengulang scene.' }
  }
  void statusSemuaScene
  return { boleh: true, alasan: '' }
}

/** Batch masih benar-benar memproses scene (bukan status basi)? */
export function batchMasihMemprosesDracin(statusBatch: string, statusSemuaScene: string[]): boolean {
  if (statusBatch !== 'queued' && statusBatch !== 'running' && statusBatch !== 'stopping') return false
  return statusSemuaScene.some((s) => s === 'queued' || s === 'generating')
}
