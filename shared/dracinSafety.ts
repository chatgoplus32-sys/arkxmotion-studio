// ─── Drama Cina: pelembutan prompt safety + status batch ───────────────────
// Bukti live 2026-12-24: scene ditolak persis "This prompt was rejected by
// the safety filter" (penghinaan/kekerasan khas dracin), lalu tombol
// "Ulangi Scene Gagal" ikut terkunci "Batch masih berjalan" padahal scene
// sudah final. Helper murni di sini dipakai worker (retry otomatis scene
// safety dengan prompt dilembutkan), route retry-scene (kunci batch), dan
// test — satu sumber aturan, tidak ditebak ulang di tiap tempat.

/** Penolakan filter keamanan upstream (submit maupun poll). */
export function ditolakSafetyFilterDracin(pesan: unknown): boolean {
  const teks = String((pesan as any)?.message || pesan || '')
  return /rejected by the safety filter|safety filter|content (was |is )?rejected|disallowed (content|elements)|filter keamanan/i.test(teks)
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
  '\n\nSAFETY-SAFE STAGING: dramatic verbal confrontation only. No physical contact, no hitting, no violence, no humiliation ritual — emotion is shown through facial expressions, tears, trembling hands, sharp dialogue and close-up reactions. Keep the same story, characters, location and emotional turn.'

/**
 * Lembutkan prompt yang ditolak safety filter. Level 1 mengganti kata
 * pemicu; level 2 (penolakan kedua) juga membuang kalimat aksi fisik yang
 * masih tersisa dan menegaskan panggung verbal aman di awal prompt.
 * Dialog inti dipertahankan (hanya kata penghinaan ekstrem diganti).
 */
export function lembutkanPromptSafetyDracin(prompt: string, level: 1 | 2 = 1): string {
  let hasil = String(prompt || '')
  for (const [pola, ganti] of PELEMBUTAN) hasil = hasil.replace(pola, ganti)
  if (level >= 2) {
    // Buang kalimat yang masih memuat sisa aksi fisik eksplisit.
    hasil = hasil
      .split(/(?<=[.!?])\s+/)
      .filter((kalimat) => !/\b(attack|assault|weapon|knife|gun|torture|abuse|menyerang|senjata|pisau|menyiksa)\b/i.test(kalimat))
      .join(' ')
    hasil = `A tense but safe family/business confrontation scene, verbal only.${hasil ? `\n\n${hasil}` : ''}`
  }
  if (!hasil.includes('SAFETY-SAFE STAGING')) hasil += CATATAN_AMAN
  return hasil
}

/** Pesan final Indonesia bila safety tetap menolak setelah retry otomatis. */
export const PESAN_SAFETY_FINAL_DRACIN =
  'Scene ini ditolak filter keamanan model video, sudah dicoba ulang otomatis 2× dengan prompt yang dilembutkan dan saldo percobaan gagal sudah dikembalikan. Tekan "Ulangi Scene Gagal" untuk mencoba lagi, atau ubah dialog/aksi scene ini jadi konfrontasi verbal tanpa kekerasan fisik lalu buat batch baru.'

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
): KeputusanRetrySceneDracin {
  if (statusSceneTarget === 'done') {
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
