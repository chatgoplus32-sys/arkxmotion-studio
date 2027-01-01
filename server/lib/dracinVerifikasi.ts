/**
 * Verifikasi dialog/narasi audio native scene Drama Cina.
 *
 * Audio scene dracin berasal dari model video (Omni Flash 1.2) — dialog
 * + narasi voice-over Bahasa Indonesia diucapkan native, tanpa TTS dan
 * tanpa subtitle. Kegagalan khasnya: dialog hilang (musik/suara saja),
 * dialog menyimpang dari naskah, atau kata anomali di ekor sesudah
 * dialog terakhir. Modul ini membuktikan isi ucapan lewat jalur
 * transkripsi yang sudah terbukti di affiliate: transkripAudioAsliAffiliate
 * (ekstrak WAV 16k mono -> Gemini flash-lite, kuota studio_ai_usage
 * tercatat) dinilai dengan ambang yang sama seperti alasanTranskripAffiliate
 * (cakupan kata >=60%, ekor anomali <=3 kata, panjang transkrip wajar).
 *
 * Modul ini TIDAK terhubung ke worker — pemanggil (worker dracin)
 * memutuskan tindak lanjut dari hasil { ok, transkrip, alasan }:
 * ok=false berarti dialog terbukti bermasalah (kandidat retry scene),
 * sedangkan kegagalan transkripsi sendiri BUKAN bukti dialog rusak,
 * jadi ok=true dengan alasan tercatat (fail-open, selaras jalur
 * affiliate) supaya scene berbayar tidak di-retry karena gangguan
 * infrastruktur transkripsi. Bedakan "terverifikasi cocok" (ok=true,
 * alasan=null) dari "lolos tanpa bukti" (ok=true, alasan terisi).
 */
import {
  anomaliEkorSajaAffiliate,
  bisukanEkorAudioAffiliate,
  estimasiTitikPotongEkor,
  kataNormalAffiliate,
  probeAudioAsliAffiliate,
  transkripAudioAsliAffiliate,
} from './affiliateNarasi.js'

/**
 * Teks ucapan yang diharapkan dari field voiceover scene tersimpan.
 * Halaman menyusunnya sebagai label + kutipan persis
 * (`Narator: "..." Sari: "..."`); label pembicara bukan ucapan dan
 * tidak boleh ikut dinilai. Tanpa kutipan, label awal dibuang.
 */
export function teksDiharapkanDariVoiceoverDracin(voiceover: string): string {
  // Placeholder tokoh mentah dari batch lama bukan ucapan — jangan
  // menghukum cakupan karenanya.
  const teks = String(voiceover || '').replace(/\{c[123]\}/g, ' ')
  const kutipan = [...teks.matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean)
  if (kutipan.length) return kutipan.join(' ')
  return teks.replace(/\b(?:Narator|[A-Z][\w.'-]{0,30}(?:\s[A-Z][\w.'-]{0,30}){0,2})\s*:\s*/g, '').trim()
}

export interface HasilNilaiTranskripDracin {
  /** true = transkrip cocok dengan dialog/narasi yang diharapkan. */
  ok: boolean
  /** Fraksi kata dialog/narasi yang muncul di transkrip (0..1). */
  cakupan: number
  /** Alasan gagal (kosong/cakupan/anomali ekor), null bila cocok. */
  alasan: string | null
}

/** Kata toleran ASR untuk audit dracin: imbuhan/angka/hubung disamakan. */
function kataToleranDracin(teks: string): string[] {
  const angka: Record<string, string> = {
    '0': 'nol', '1': 'satu', '2': 'dua', '3': 'tiga', '4': 'empat',
    '5': 'lima', '6': 'enam', '7': 'tujuh', '8': 'delapan', '9': 'sembilan',
    '10': 'sepuluh', '100': 'seratus', '1000': 'seribu',
  }
  return kataNormalAffiliate(String(teks || '').replace(/\{c[123]\}/g, ' '))
    .flatMap((k) => (angka[k] || k).split('-')).filter(Boolean)
    .map((k) => (k.length >= 6 && /(nya|mu|ku|lah|kah)$/.test(k) && !/^(hanya|punya)$/.test(k)
      ? k.replace(/(nya|mu|ku|lah|kah)$/, '')
      : k))
}

/**
 * Nilai transkrip audio scene vs teks dialog+narasi yang diharapkan.
 * Murni (tanpa I/O) supaya ambangnya bisa diuji langsung.
 *
 * - Teks diharapkan kosong (scene tanpa dialog/narasi): ok, tidak ada
 *   yang perlu dibuktikan.
 * - Transkrip kosong/nyaris kosong padahal ada dialog: gagal — audio
 *   native tidak mengucapkan dialognya (musik/suara saja).
 * - Dialog sangat pendek (<=2 kata, mis. "Pergi!"): cukup kata itu
 *   terdengar; ambang affiliate menolak transkrip <2 kata sehingga
 *   jalur pendek ini dinilai sendiri, termasuk ekor anomali >3 kata.
 * - Selain itu ambang affiliate dipakai apa adanya: cakupan >=60%
 *   kata diharapkan muncul di transkrip, kata sesudah kemunculan
 *   terakhir kata penutup <=3 (anomali ekor), dan transkrip tidak
 *   jauh lebih panjang dari naskah (improvisasi/anomali).
 */
export function nilaiTranskripDracin(
  transkrip: string,
  dialogNarasiTeks: string,
): HasilNilaiTranskripDracin {
  const kataT = kataNormalAffiliate(transkrip || '')
  const kataS = kataNormalAffiliate(dialogNarasiTeks || '')
  if (!kataS.length) return { ok: true, cakupan: 1, alasan: null }
  const setT = new Set(kataT)
  const cakupan = kataS.filter((k) => setT.has(k)).length / kataS.length
  if (!kataT.length) {
    return {
      ok: false,
      cakupan: 0,
      alasan: 'transkrip dialog kosong (audio native tanpa ucapan dialog/narasi)',
    }
  }
  if (kataS.length <= 2) {
    if (cakupan < 1) {
      return {
        ok: false,
        cakupan,
        alasan: `transkrip tidak cocok dialog/narasi (cakupan ${Math.round(cakupan * 100)}%)`,
      }
    }
    const idxTerakhir = kataT.lastIndexOf(kataS[kataS.length - 1])
    if (idxTerakhir >= 0 && kataT.length - idxTerakhir - 1 > 3) {
      return {
        ok: false,
        cakupan,
        alasan: `kata anomali ekor sesudah dialog terakhir (${kataT.slice(idxTerakhir + 1).join(' ').slice(0, 60)})`,
      }
    }
    return { ok: true, cakupan, alasan: null }
  }
  // Audit dracin sendiri (bukan ambang longgar affiliate apa adanya):
  // kata disamakan toleran ASR (imbuhan -nya/-mu/-ku/-lah/-kah,
  // angka digit vs kata, tanda hubung), ekor anomali hanya kata
  // PENUTUP transkrip yang bukan kata naskah (narator penutup sesudah
  // dialog terakhir adalah naskah sah, bukan ekor), dan urutan
  // narasi/dialog tidak menghukum. Peringatan hanya anomali nyata:
  // cakupan rendah, ekor asing panjang, atau improvisasi jauh lebih
  // panjang dari naskah.
  const t = kataToleranDracin(transkrip || '')
  const skrip = kataToleranDracin(dialogNarasiTeks || '')
  const setToleran = new Set(t)
  const cakupanToleran = skrip.length
    ? skrip.filter((k) => setToleran.has(k)).length / skrip.length
    : 1
  if (cakupanToleran < 0.6) {
    return {
      ok: false,
      cakupan: cakupanToleran,
      alasan: `transkrip tidak cocok dialog/narasi (cakupan ${Math.round(cakupanToleran * 100)}%)`,
    }
  }
  const setSkrip = new Set(skrip)
  let ekorAsing = 0
  for (let i = t.length - 1; i >= 0 && !setSkrip.has(t[i]); i--) ekorAsing++
  if (ekorAsing > 3) {
    return {
      ok: false,
      cakupan: cakupanToleran,
      alasan: `kata anomali ekor sesudah dialog terakhir (${t.slice(t.length - ekorAsing).join(' ').slice(0, 60)})`,
    }
  }
  if (t.length > skrip.length * 1.6 + 4) {
    return {
      ok: false,
      cakupan: cakupanToleran,
      alasan: 'transkrip jauh lebih panjang dari dialog/narasi (improvisasi/anomali)',
    }
  }
  return { ok: true, cakupan: cakupanToleran, alasan: null }
}

export interface HasilVerifikasiAudioSceneDracin {
  /** false hanya bila dialog terbukti bermasalah (lihat header modul). */
  ok: boolean
  /** Transkrip audio native scene ('' bila tidak ditranskripsikan). */
  transkrip: string
  /** Alasan gagal / catatan lolos tanpa bukti; null bila terverifikasi. */
  alasan: string | null
}

export interface DepsVerifikasiDracin {
  /** Pengganti transkripAudioAsliAffiliate untuk test. */
  transkripAudioAsli?: (video: Buffer, userId: number) => Promise<string>
  /** Batas tunggu transkripsi; lewat = lolos tanpa bukti (bukan terverifikasi). */
  timeoutMs?: number
}

/** Transkripsi sehat terukur puluhan detik; 90 detik cukup longgar tanpa
 *  menahan finalisasi scene sampai batas kerasnya. */
export const TIMEOUT_VERIFIKASI_DIALOG_DRACIN_MS = 90_000

/**
 * Hasil fail-open yang JUJUR: dialog lolos TANPA bukti, bukan
 * terverifikasi cocok. alasan selalu terisi eksplisit (tidak pernah
 * null) supaya pemanggil/UI/log tidak bisa membacanya sebagai bukti
 * dialog cocok — dulu timeout finalisasi di worker dipetakan ke
 * { ok: true, alasan: null } persis seperti terverifikasi.
 */
export function hasilLolosTanpaBuktiVerifikasiDracin(sebab: string): HasilVerifikasiAudioSceneDracin {
  return {
    ok: true,
    transkrip: '',
    alasan: `${String(sebab || 'verifikasi transkrip tidak selesai').slice(0, 200)} — dialog lolos tanpa bukti (tidak terverifikasi cocok)`,
  }
}

/**
 * Verifikasi satu scene: transkripsikan audio native-nya lalu nilai
 * terhadap teks dialog+narasi yang diharapkan. Tidak pernah melempar.
 *
 * - Teks diharapkan kosong: ok tanpa transkripsi (hemat kuota).
 * - Buffer video kosong: ok=false (scene memang tidak punya audio).
 * - Transkripsi gagal (kunci kosong/batas harian/upstream): ok=true
 *   + alasan tercatat — bukan bukti dialog rusak, jangan retry scene
 *   berbayar karenanya.
 */
export async function verifikasiAudioSceneDracin(
  video: Buffer,
  userId: number,
  teksDiharapkan: string,
  deps: DepsVerifikasiDracin = {},
): Promise<HasilVerifikasiAudioSceneDracin> {
  const diharapkan = String(teksDiharapkan || '').trim()
  if (!diharapkan) return { ok: true, transkrip: '', alasan: null }
  if (!video?.length) {
    return { ok: false, transkrip: '', alasan: 'video scene kosong — dialog tidak bisa diverifikasi' }
  }
  let transkrip: string
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_VERIFIKASI_DIALOG_DRACIN_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    transkrip = String(
      await Promise.race([
        (deps.transkripAudioAsli || transkripAudioAsliAffiliate)(video, userId),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`timeout sesudah ${Math.round(timeoutMs / 1000)} detik`)),
            timeoutMs,
          )
          timer.unref?.()
        }),
      ]) || '',
    ).trim()
  } catch (e: any) {
    // Gagal/timeout transkripsi BUKAN bukti dialog rusak (jangan retry
    // scene berbayar), tetapi juga BUKAN bukti dialog cocok: alasan
    // eksplisit lolos-tanpa-bukti, tidak pernah null/terverifikasi.
    const pesan = String(e?.message || e).slice(0, 140)
    return hasilLolosTanpaBuktiVerifikasiDracin(
      pesan.startsWith('timeout')
        ? `verifikasi transkrip ${pesan}`
        : `verifikasi transkrip gagal (${pesan})`,
    )
  } finally {
    if (timer) clearTimeout(timer)
  }
  const nilai = nilaiTranskripDracin(transkrip, diharapkan)
  return { ok: nilai.ok, transkrip, alasan: nilai.alasan }
}

export interface HasilBersihEkorDracin {
  ok: boolean
  buffer: Buffer
  catatan: string
}

export interface DepsBersihEkorDracin {
  transkripAudioAsli?: (video: Buffer, userId: number) => Promise<string>
  bisukanEkor?: (video: Buffer, titikDetik: number) => Promise<Buffer>
  durasiDetik?: number
}

/**
 * Anomali HANYA ekor sesudah dialog terakhir (dialog+narasi utuh,
 * lalu pengulangan/gibberish mengisi sisa durasi — pola terbukti
 * Affiliate 27 Des 2026): bisukan ekornya di finishing dan buktikan
 * dengan transkrip ulang audit dracin, selesai TANPA generate ulang
 * scene berbayar. Anomali lain (sapaan, improvisasi, loop tengah,
 * dialog tidak utuh) bukan kandidat: ok=false, pemanggil lanjut ke
 * retry dialog seperti sebelumnya. Gagal verifikasi = gagal aman,
 * buffer asli dipertahankan.
 */
export async function bersihkanEkorSceneDracin(
  video: Buffer,
  userId: number,
  teksDiharapkan: string,
  transkrip: string,
  deps: DepsBersihEkorDracin = {},
): Promise<HasilBersihEkorDracin> {
  const gagal = (catatan: string): HasilBersihEkorDracin => ({ ok: false, buffer: video, catatan })
  const ekorSaja = anomaliEkorSajaAffiliate(transkrip || '', teksDiharapkan || '')
  if (!ekorSaja) return gagal('bukan anomali ekor-saja')
  try {
    const durasi = deps.durasiDetik ?? (await probeAudioAsliAffiliate(video)).durasiDetik
    if (!(durasi > 1)) return gagal('durasi scene tidak terbaca')
    const titikAwal = estimasiTitikPotongEkor(ekorSaja.kataDialog, ekorSaja.kataTotal, [], durasi)
    if (titikAwal === null) return gagal('titik potong ekor tidak aman')
    for (const geser of [0, 0.35, 0.7]) {
      const titik = titikAwal + geser
      if (titik > durasi - 0.2) break
      const dibisukan = await (deps.bisukanEkor || bisukanEkorAudioAffiliate)(video, titik)
      const transkripUlang = await (deps.transkripAudioAsli || transkripAudioAsliAffiliate)(dibisukan, userId)
      if (nilaiTranskripDracin(transkripUlang, teksDiharapkan).ok) {
        return {
          ok: true,
          buffer: dibisukan,
          catatan: `ekor sesudah dialog terakhir dibisukan di finishing pada detik ${titik.toFixed(2)} (ekor: ${ekorSaja.ekor.slice(0, 60)}) — transkrip ulang cocok dialog/narasi, tanpa generate ulang`,
        }
      }
    }
    return gagal('verifikasi transkrip ulang sesudah bisukan ekor belum cocok')
  } catch (e: any) {
    return gagal(`bisukan ekor gagal (${String(e?.message || e).slice(0, 140)})`)
  }
}
