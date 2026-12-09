/**
 * Auto Content — runtime untuk template library → generate video.
 *
 * Data template berasal dari ekstraksi implementasi auto-content di
 * nexabot.id (lihat autoContentData.ts). Perbedaan utama dengan sumber:
 * nexabot mengirim `prompt:""` dan menyusun prompt di server, sedangkan
 * ARKX menyusun prompt di client lewat `autoContentPrompt` di bawah —
 * karena server builder-nya tidak bisa diakses.
 *
 * Backend generate: ARKX Nxbot (t2v / i2v), pola sama dengan MusicGenerator —
 * charge wallet → submit → poll → save.
 */
import {
  AUTO_CONTENT_CATEGORIES,
  AUTO_CONTENT_FIELDS,
  AUTO_CONTENT_IMAGES,
  AUTO_CONTENT_TEMPLATES,
  type AutoContentCategory,
  type AutoContentField,
  type AutoContentImageSlot,
  type AutoContentTemplate,
} from './autoContentData'

export {
  AUTO_CONTENT_CATEGORIES,
  AUTO_CONTENT_LANGUAGES,
  AUTO_CONTENT_TEMPLATES,
} from './autoContentData'
export type {
  AutoContentCategory,
  AutoContentField,
  AutoContentImageSlot,
  AutoContentOption,
  AutoContentTemplate,
} from './autoContentData'

/** Pilihan durasi (detik) — mengikuti default di sumber. */
export const AUTO_CONTENT_DURATIONS = [8, 10, 15] as const
/** Pilihan resolusi video ARKX Nxbot (lihat NexabotSubmitParams.resolution). */
export const AUTO_CONTENT_RESOLUTIONS = [720, 1080] as const

export function autoContentTemplateById(id: string): AutoContentTemplate | undefined {
  return AUTO_CONTENT_TEMPLATES.find((t) => t.id === id)
}

export function autoContentCategory(id: string): AutoContentCategory | undefined {
  return AUTO_CONTENT_CATEGORIES.find((c) => c.id === id)
}

/** Decode indeks field pada template → definisi field final. */
export function autoContentFieldsOf(t: AutoContentTemplate): AutoContentField[] {
  return t.fields.map((i) => AUTO_CONTENT_FIELDS[i])
}

/** Decode indeks slot gambar pada template → definisi slot final. */
export function autoContentImagesOf(t: AutoContentTemplate): AutoContentImageSlot[] {
  return t.images.map((i) => AUTO_CONTENT_IMAGES[i])
}

/** Nilai awal form: default dari field (select punya default bawaan). */
export function autoContentDefaultAnswers(t: AutoContentTemplate): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of autoContentFieldsOf(t)) out[f.id] = f.default ?? ''
  return out
}

/** Label manusiawi untuk nilai select (value → label). */
export function autoContentSelectLabel(f: AutoContentField, value: string): string {
  return f.options?.find((o) => o.value === value)?.label ?? value
}

/** 1 = 16:9 landscape, 2 = 9:16 vertical (parameter rasio ARKX Nxbot). */
export function autoContentOrientation(ratio: number): string {
  return ratio === 1 ? '16:9 landscape' : '9:16 vertical'
}

/**
 * Susun prompt video dari jawaban form.
 *
 * Struktur: instruksi durasi/arah + scene (deskripsi template, sudah
 * menggambarkan adegan) + tiap field terisi sebagai baris berlabel
 * (nilai select memakai label, bukan kodingan) + blok voiceover untuk
 * template bersuara.
 */
export function autoContentPrompt(
  t: AutoContentTemplate,
  answers: Record<string, string>,
  opts: { duration: number; ratio: number; languageLabel?: string; voice?: boolean },
): string {
  // Default mengikuti template; user boleh mematikan voiceover lewat opts.voice.
  const voice = opts.voice ?? t.voice
  const lines: string[] = []
  lines.push(
    `Create a ${opts.duration}-second ${autoContentOrientation(opts.ratio)} video for social media.`,
  )
  lines.push(`Scene: ${t.description}`)

  for (const f of autoContentFieldsOf(t)) {
    const raw = (answers[f.id] ?? '').trim()
    if (!raw) continue
    // Field "custom line" ditangani di blok voiceover agar tidak dobel.
    if (f.id === 'script' && voice) continue
    const value = f.type === 'select' ? autoContentSelectLabel(f, raw) : raw
    lines.push(`${f.label}: ${value}`)
  }

  if (voice) {
    const script = (answers.script ?? '').trim()
    const lang = opts.languageLabel && opts.languageLabel !== 'English' ? opts.languageLabel : null
    if (script) {
      lines.push(`Voiceover${lang ? ` in ${lang}` : ''}: "${script}"`)
    } else {
      lines.push(
        `Voiceover${lang ? ` in ${lang}` : ''}: a short, natural spoken line that introduces the product and fits the scene.`,
      )
    }
  }

  return lines.join('\n')
}

/**
 * Validasi sebelum generate. Mengembalikan daftar pesan galat (kosong =
 * lolos). `uploaded` = id slot gambar yang sudah dipilih filenya.
 */
export function autoContentValidate(
  t: AutoContentTemplate,
  answers: Record<string, string>,
  uploaded: string[],
): string[] {
  const errs: string[] = []
  for (const f of autoContentFieldsOf(t)) {
    if (f.required && !(answers[f.id] ?? '').trim()) {
      errs.push(`"${f.label}" wajib diisi`)
    }
  }
  for (const s of autoContentImagesOf(t)) {
    if (s.required && !uploaded.includes(s.id)) {
      errs.push(`Foto "${s.label}" wajib diunggah`)
    }
  }
  return errs
}
