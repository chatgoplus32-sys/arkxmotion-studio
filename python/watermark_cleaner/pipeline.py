"""
=============================================================================
PIPELINE LENGKAP PEMBERSIHAN WATERMARK RUNNINGHUB SETELAH GENERATE
=============================================================================
Alur Standar Industri (End-to-End):

[1. RUNNINGHUB OUTPUT DITERIMA]
         │ (Task ID + URL CDN RunningHub)
         ▼
[2. STREAM DOWNLOAD & VALIDASI HEADER]
         │ Memastikan bukan HTML error/corrupt (cek b"ftyp"/b"moov"/b"mdat")
         ▼
[3. PROBE DIMENSI & ORIENTASI]
         │ FFprobe menentukan rasio (Portrait 9:16 vs Landscape 16:9)
         ▼
[4. AUTO TOP-CROP & LOSSLESS RESCALING]
         │ Potong banner watermark RunningHub di strip atas
         │ Rescale kembali ke resolusi asli (CRF 18, Audio copy)
         ▼
[5. VERIFIKASI & FINALISASI OUTPUT]
         │ File No-WM siap disajikan ke user atau diupload ke CDN / R2
=============================================================================
"""
import os
import time
import uuid
import re
import logging
from typing import Dict, Any, Optional
from urllib.parse import urlparse
from watermark_cleaner import RunningHubWatermarkCleaner

# ── Batas keamanan (P0 audit animasi 7 Des 2026) ─────────────────────────
# Pipeline ini juga bisa dipanggil langsung lewat cli.py, jadi validasi di
# sini adalah pertahanan lapis kedua setelah route HTTP (allowlist yang sama).
#   • Python TIDAK mengunduh URL lagi (fail-closed, anti TOCTOU
#     DNS-rebinding): server mengunduh ter-pin, Python terima file lokal.
#   • task_id hanya [A-Za-z0-9_-]+ (tutup traversal nama file).
#   • Unduhan dibatasi 500 MB sambil streaming (tutup disk-fill DoS).
MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024
ALLOWED_VIDEO_HOST_SUFFIXES = (".xiaoyaoyou.com",)
TASK_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def validate_clean_video_url(video_url: str) -> None:
    parsed = urlparse(video_url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or parsed.username or parsed.password:
        raise ValueError("URL video harus HTTPS tanpa kredensial.")
    if host == "xiaoyaoyou.com" or host.endswith(ALLOWED_VIDEO_HOST_SUFFIXES):
        return
    raise ValueError(f"Host video tidak diizinkan: {host or '-'}")


def validate_task_id(task_id: str) -> None:
    if not TASK_ID_RE.match(task_id or ""):
        raise ValueError(f"task_id tidak valid: {task_id!r}")

logger = logging.getLogger("RH_Pipeline")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)


class RunningHubPostProcessPipeline:
    def __init__(self, output_dir: str = "./outputs", cleaner: Optional[RunningHubWatermarkCleaner] = None):
        self.output_dir = os.path.abspath(output_dir)
        os.makedirs(self.output_dir, exist_ok=True)
        self.cleaner = cleaner or RunningHubWatermarkCleaner()

    def step1_download_and_validate(self, video_url: str, task_id: str) -> str:
        """
        Unduhan URL TIDAK lagi dilakukan di Python (fail-closed).

        Dulu requests.get di sini me-resolve ulang hostname dan mengikuti
        redirect tanpa validasi, jadi validasi allowlist+DNS di Node tidak
        mengikat koneksi ini sama sekali (TOCTOU DNS-rebinding). Server
        sekarang mengunduh dengan koneksi ter-pin ke IP tervalidasi
        (server/lib/runninghubWatermarkClean.ts) dan memanggil cli.py
        dengan --input <file lokal>. Pemakaian manual: unduh file dulu,
        lalu pakai --input.
        """
        validate_task_id(task_id)
        validate_clean_video_url(video_url)
        raise RuntimeError(
            "Unduhan URL dari Python dimatikan (anti DNS-rebinding): "
            "unduh file lewat server lalu pakai cli.py --input <file lokal>."
        )

    def step2_clean_watermark(self, raw_video_path: str, task_id: str) -> str:
        """
        Langkah 2: Menghapus watermark banner atas RunningHub secara presisi.
        """
        clean_output_path = os.path.join(self.output_dir, f"clean_{task_id}.mp4")
        logger.info(f"[Langkah 2] Memproses penghapusan watermark via FFmpeg...")

        start_time = time.time()
        success = self.cleaner.clean_video(
            input_path=raw_video_path,
            output_path=clean_output_path,
            crf=18,
            preset="fast"
        )
        duration = time.time() - start_time

        if not success or not os.path.exists(clean_output_path):
            raise RuntimeError("FFmpeg gagal menghasilkan video bebas watermark.")

        logger.info(f"[Langkah 2] Selesai membersihkan watermark dalam {duration:.1f} detik!")
        return clean_output_path

    def process(self, task_id: str, video_url: str, keep_raw: bool = False) -> Dict[str, Any]:
        """
        Menjalankan seluruh alur pipa pemrosesan:
        1. Terima URL & Task ID
        2. Unduh & Validasi
        3. Hapus Watermark
        4. Kembalikan data metadata & path file bersih
        """
        logger.info(f"=== MEMULAI PIPELINE PEMBERSIHAN UNTUK TASK: {task_id} ===")
        # Validasi di titik masuk (pertahanan lapis kedua setelah route HTTP).
        validate_task_id(task_id)
        validate_clean_video_url(video_url)
        raw_path = None
        try:
            # 1. Download
            raw_path = self.step1_download_and_validate(video_url, task_id)

            # 2. Pembersihan
            clean_path = self.step2_clean_watermark(raw_path, task_id)

            # 3. Ambil spek video bersih
            specs = self.cleaner.probe_video(clean_path)

            return {
                "success": True,
                "task_id": task_id,
                "clean_video_path": clean_path,
                "raw_video_path": raw_path if keep_raw else None,
                "width": specs["width"],
                "height": specs["height"],
                "aspect_ratio": specs["aspect_ratio"],
                "file_size_mb": round(os.path.getsize(clean_path) / (1024 * 1024), 2),
                "is_watermark_free": True
            }
        except Exception as e:
            logger.error(f"Pipeline gagal untuk {task_id}: {e}")
            return {
                "success": False,
                "task_id": task_id,
                "error": str(e),
                "is_watermark_free": False
            }
        finally:
            # Bersihkan file raw jika tidak diminta disimpan
            if not keep_raw and raw_path and os.path.exists(raw_path):
                try:
                    os.remove(raw_path)
                except Exception:
                    pass
