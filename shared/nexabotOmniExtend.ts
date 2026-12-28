// ─── Prompt bawaan Extend Video Omni Flash 1.2 (mode extend) ───────────────
// Satu sumber kebenaran untuk UI member, validator server, dan relay lama.
//
// Di UI prompt Extend memang opsional ("boleh dikosongkan" — AI menyambung
// kelanjutan video sumber). Tapi payload yang dikirim ke antrean server /
// upstream TIDAK boleh kosong: validator server mewajibkan prompt untuk
// omni_flash dan upstream menolak prompt kosong. Jadi prompt kosong diganti
// prompt kelanjutan bawaan yang netral di titik kirim, bukan di UI — member
// tetap boleh mengosongkan, dan prompt yang diisi member tidak diubah
// selain trim yang sudah ada.

export const OMNI_EXTEND_DEFAULT_PROMPT =
  'Continue this video seamlessly from the last frame: keep the same subject, ' +
  'scene, lighting, camera movement, and visual style, with natural, smooth ' +
  'motion and no cuts or scene changes.'

/**
 * Prompt Extend yang siap dikirim: isi member apa adanya (trim saja), atau
 * prompt kelanjutan bawaan bila member mengosongkannya. Hanya untuk mode
 * extend — mode lain prompt-nya tetap wajib dan tidak boleh diganti diam-diam.
 */
export function omniExtendPromptOrDefault(prompt: unknown): string {
  const text = typeof prompt === 'string' ? prompt.trim() : ''
  return text || OMNI_EXTEND_DEFAULT_PROMPT
}
