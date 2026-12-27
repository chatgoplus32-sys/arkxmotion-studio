/**
 * Shim paritas: implementasi contour repair kini tinggal di
 * shared/geminiContourRepair.ts supaya klien dan server (watermarkCleaner
 * mode geminiKhusus Affiliate) memakai satu implementasi yang sama.
 * Import lama (`@/lib/gemini-contour-repair`, `./gemini-contour-repair`)
 * tetap bekerja apa adanya.
 */
export { repairDarkOutlineContourROI, CONTOUR_REPAIR_SIZE } from '../../shared/geminiContourRepair.js'
