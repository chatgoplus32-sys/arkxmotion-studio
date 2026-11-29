/**
 * Tipe minimal untuk endpoint serverless lama di folder `api/`.
 *
 * Folder `api/` tidak dipakai produksi (lihat README.md) — produksi berjalan
 * di Express (`server/`). File ini menggantikan `@vercel/node` yang dulu
 * diimpor hanya untuk `VercelRequest`/`VercelResponse`, sehingga dependency
 * dev yang besar dan memiliki advisory keamanan tidak perlu dipasang.
 *
 * Endpoint-endpoint ini memakai request/response secara sangat longgar
 * (body mentah, header string, async iterator, helper formidable, dll),
 * jadi tipe `any` sengaja dipakai agar perilaku typecheck tidak berubah.
 */
export type VercelRequest = any
export type VercelResponse = any
