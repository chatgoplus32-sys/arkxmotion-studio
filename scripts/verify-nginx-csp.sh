#!/usr/bin/env bash
# ============================================================
# Verifikasi nginx + CSP arkxmotion-studio.
#
# Kenapa ada: conf nginx di repo TIDAK ikut ter-deploy otomatis
# (lihat README). Setelah memasang conf manual di VPS, script ini
# membuktikan header yang benar-benar terkirim sama dengan yang
# dijanjikan repo — bukan sekadar file-nya sudah disalin.
#
# Pakai:
#   bash scripts/verify-nginx-csp.sh                 # cek statis repo saja
#   bash scripts/verify-nginx-csp.sh --live          # + cek https://arkxmotion-studio.win
#   bash scripts/verify-nginx-csp.sh --live https://arkxmotion-studio.win \
#       --staging https://staging.arkxmotion-studio.win
#   bash scripts/verify-nginx-csp.sh --nginx-test    # + `nginx -t` (di VPS)
#
# Exit 0 = semua lolos, 1 = ada yang gagal. Tidak butuh kredensial;
# cek /studio/ sengaja tanpa login (harus ditolak gerbang Pro).
# ============================================================
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MAIN_CONF="$ROOT/nginx/arkxmotion-studio.conf"
STAGING_CONF="$ROOT/nginx/staging.arkxmotion-studio.win.conf"
LIVE=0
NGINX_TEST=0
BASE="https://arkxmotion-studio.win"
STAGING_BASE=""
GAGAL=0

while [ $# -gt 0 ]; do
  case "$1" in
    --live) LIVE=1; if [ $# -gt 1 ] && [ "${2#--}" = "$2" ]; then BASE="${2%/}"; shift; fi ;;
    --staging) STAGING_BASE="${2%/}"; shift ;;
    --nginx-test) NGINX_TEST=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Argumen tidak dikenal: $1" >&2; exit 2 ;;
  esac
  shift
done

lolos() { echo "  ✓ $1"; }
gagal() { echo "  ✗ $1"; GAGAL=1; }
lewati() { echo "  – $1 (dilewati)"; }

# CSP yang diharapkan diambil dari conf repo (sumber yang sama dengan yang
# dijaga test/cspHeaders.test.ts terhadap server/lib/securityHeaders.ts).
# CSP utama = satu-satunya yang memuat frame-src staging + manifest-src;
# CSP studio = satu-satunya dengan script 'unsafe-inline'.
ambil_csp() { # $1 = pola pembeda
  grep -F 'add_header Content-Security-Policy' "$MAIN_CONF" \
    | grep -F "$1" | head -1 \
    | sed -E 's/.*add_header Content-Security-Policy "([^"]+)".*/\1/'
}
MAIN_CSP="$(ambil_csp "frame-src 'self' https://staging.arkxmotion-studio.win")"
STUDIO_CSP="$(ambil_csp "script-src 'self' 'unsafe-inline'")"

echo "== Cek statis repo =="
[ -f "$MAIN_CONF" ] && lolos "nginx/arkxmotion-studio.conf ada" || gagal "conf utama tidak ada"
[ -f "$STAGING_CONF" ] && lolos "nginx/staging.arkxmotion-studio.win.conf ada" || gagal "conf staging tidak ada"
[ -n "$MAIN_CSP" ] && lolos "CSP utama terbaca dari conf" || gagal "CSP utama tidak ditemukan di conf"
[ -n "$STUDIO_CSP" ] && lolos "CSP studio terbaca dari conf" || gagal "CSP studio tidak ditemukan di conf"

if [ -n "$MAIN_CSP" ]; then
  case "$MAIN_CSP" in *"script-src 'self' blob: https://telegram.org 'sha256-"*) lolos "script-src utama tanpa unsafe-inline (hash JSON-LD)" ;; *) gagal "script-src utama berubah/tidak dikenal" ;; esac
  case "$MAIN_CSP" in *"style-src-elem 'self' https://fonts.googleapis.com 'sha256-"*) lolos "style-src-elem utama eksplisit + hash (tanpa unsafe-inline)" ;; *) gagal "style-src-elem utama tidak ada/berubah" ;; esac
  case "$MAIN_CSP" in *wss:*|*ws:*) gagal "connect-src utama masih memuat ws:/wss:" ;; *) lolos "connect-src utama tanpa ws:/wss:" ;; esac
  case "$MAIN_CSP" in *"frame-src 'self' https://staging.arkxmotion-studio.win"*) lolos "frame-src utama hanya self + origin staging" ;; *) gagal "frame-src utama berubah" ;; esac
fi
if [ -n "$STUDIO_CSP" ]; then
  case "$STUDIO_CSP" in *wss:*) gagal "CSP studio masih memuat wss:" ;; *) lolos "CSP studio tanpa wss:" ;; esac
  case "$STUDIO_CSP" in *"frame-src 'self';"*) lolos "frame-src studio hanya 'self'" ;; *) gagal "frame-src studio bukan hanya 'self'" ;; esac
fi

# Semua CSP di conf utama harus salah satu dari tiga nilai yang dikenal —
# nilai lain berarti drift dari konstanta server.
if [ -n "$MAIN_CSP" ] && [ -n "$STUDIO_CSP" ]; then
  ASING=0
  while IFS= read -r csp; do
    [ "$csp" = "$MAIN_CSP" ] || [ "$csp" = "$STUDIO_CSP" ] \
      || [ "$csp" = "default-src 'none'; sandbox" ] || ASING=1
  done <<EOF
$(grep -oE 'add_header Content-Security-Policy "[^"]+"' "$MAIN_CONF" | sed -E 's/.*"([^"]+)"/\1/')
EOF
  [ "$ASING" -eq 0 ] && lolos "semua CSP nginx dikenal (main/studio/sandbox, tanpa drift)" \
    || gagal "ada CSP nginx yang tidak dikenal (drift dari securityHeaders.ts?)"
fi

# Vhost staging: hanya /staging/ ke router, tanpa CSP nginx, sisanya 404.
if [ -f "$STAGING_CONF" ]; then
  grep -q 'server_name staging.arkxmotion-studio.win;' "$STAGING_CONF" \
    && lolos "vhost staging: server_name benar" || gagal "vhost staging: server_name salah"
  grep -q 'proxy_pass http://127.0.0.1:8890;' "$STAGING_CONF" \
    && lolos "vhost staging: /staging/ ke router :8890" || gagal "vhost staging: proxy router tidak ada"
  if grep -q 'add_header Content-Security-Policy' "$STAGING_CONF"; then
    gagal "vhost staging memasang CSP nginx (akan mengiris CSP sandbox router)"
  else
    lolos "vhost staging tanpa CSP nginx (router memasang sandbox)"
  fi
  grep -q 'return 404;' "$STAGING_CONF" \
    && lolos "vhost staging: path selain /staging/ 404" || gagal "vhost staging: tidak ada 404 untuk path lain"
fi

if [ "$NGINX_TEST" -eq 1 ]; then
  if command -v nginx >/dev/null 2>&1; then
    if nginx -t 2>&1 | sed 's/^/    /'; then lolos "nginx -t"; else gagal "nginx -t gagal"; fi
  else
    gagal "--nginx-test diminta tapi binary nginx tidak ada di mesin ini"
  fi
fi

# ── Cek live ────────────────────────────────────────────────────────────────
# Ambil header respons (tanpa body). Cetak "STATUS" di baris pertama,
# lalu header apa adanya. -k TIDAK dipakai: sertifikat harus valid.
ambil_header() { # $1 = URL
  curl -sS -m 20 -D - -o /dev/null "$1" 2>/dev/null | tr -d '\r'
}
status_dari() { printf '%s\n' "$1" | head -1 | awk '{print $2}'; }
header_dari() { # $1 = blok header, $2 = nama header (semua nilai, satu per baris)
  printf '%s\n' "$1" | grep -i "^$2:" | sed -E "s/^[^:]+:[[:space:]]*//"
}

cek_csp_persis() { # $1 = label, $2 = blok header, $3 = CSP yang diharapkan
  local nilai jumlah cocok=1
  nilai="$(header_dari "$2" 'content-security-policy')"
  jumlah="$(printf '%s\n' "$nilai" | grep -c . || true)"
  [ -n "$nilai" ] || cocok=0
  while IFS= read -r baris; do
    [ -z "$baris" ] || [ "$baris" = "$3" ] || cocok=0
  done <<EOF
$nilai
EOF
  # Dua header CSP identik (nginx + Express di lokasi proxy) tidak apa-apa:
  # browser mengirisnya dan hasilnya sama. Yang gagal: nilai berbeda/absen.
  if [ "$cocok" -eq 1 ]; then lolos "$1: CSP persis sama dengan repo ($jumlah header)"
  else gagal "$1: CSP live berbeda dari repo: ${nilai:-<tidak ada>}"; fi
}

if [ "$LIVE" -eq 1 ]; then
  echo "== Cek live: $BASE =="
  H="$(ambil_header "$BASE/")"
  if [ -z "$H" ]; then
    gagal "$BASE/ tidak bisa dihubungi (DNS/TLS/jaringan?)"
  else
    [ "$(status_dari "$H")" = "200" ] && lolos "GET / → 200" || gagal "GET / → $(status_dari "$H") (harap 200)"
    cek_csp_persis "GET /" "$H" "$MAIN_CSP"
    header_dari "$H" 'strict-transport-security' | grep -q 'max-age=' \
      && lolos "HSTS terkirim" || gagal "HSTS tidak ada di /"
    [ "$(header_dari "$H" 'x-content-type-options')" = "nosniff" ] \
      && lolos "X-Content-Type-Options: nosniff" || gagal "nosniff tidak ada di /"
  fi

  H="$(ambil_header "$BASE/__verify-nginx-csp-tidak-ada__")"
  [ "$(status_dari "$H")" = "404" ] && lolos "URL tidak dikenal → 404 (bukan 200)" \
    || gagal "URL tidak dikenal → $(status_dari "$H") (harap 404)"

  # Gerbang Pro /studio/: tanpa login tidak boleh 200 (konten studio bocor
  # statis dari disk). Redirect/401/403 semuanya bukti gerbang Node jalan.
  H="$(ambil_header "$BASE/studio/")"
  case "$(status_dari "$H")" in
    301|302|303|307|308|401|403) lolos "GET /studio/ tanpa login → $(status_dari "$H") (gerbang Pro jalan)" ;;
    *) gagal "GET /studio/ tanpa login → $(status_dari "$H") (harap redirect/401/403, BUKAN 200)" ;;
  esac

  # /staging/ di origin utama: CSP harus sandbox router, BUKAN CSP utama.
  H="$(ambil_header "$BASE/staging/")"
  S="$(status_dari "$H")"
  if [ "$S" = "502" ] || [ -z "$S" ]; then
    gagal "GET /staging/ → ${S:-<gagal>} (router :8890 mati?)"
  elif header_dari "$H" 'content-security-policy' | grep -qF "$MAIN_CSP"; then
    gagal "GET /staging/ teriris CSP utama (artefak akan patah)"
  else
    lolos "GET /staging/ → $S, CSP bukan CSP utama (sandbox router)"
  fi
fi

if [ -n "$STAGING_BASE" ]; then
  echo "== Cek live staging: $STAGING_BASE =="
  H="$(ambil_header "$STAGING_BASE/")"
  if [ -z "$H" ]; then
    gagal "$STAGING_BASE/ tidak bisa dihubungi (DNS/sertifikat belum siap? lihat docs/staging-origin.md)"
  else
    [ "$(status_dari "$H")" = "404" ] && lolos "GET staging / → 404 (tidak ada aplikasi utama di origin ini)" \
      || gagal "GET staging / → $(status_dari "$H") (harap 404)"
    H2="$(ambil_header "$STAGING_BASE/staging/")"
    S="$(status_dari "$H2")"
    if [ "$S" = "502" ] || [ -z "$S" ]; then
      gagal "GET staging /staging/ → ${S:-<gagal>} (router :8890 mati?)"
    elif header_dari "$H2" 'content-security-policy' | grep -qF "$MAIN_CSP"; then
      gagal "GET staging /staging/ teriris CSP utama"
    else
      lolos "GET staging /staging/ → $S, CSP sandbox router"
    fi
    # http:// harus redirect ke https:// (hanya bila base memang https).
    case "$STAGING_BASE" in
      https://*)
        H3="$(ambil_header "http://${STAGING_BASE#https://}/")"
        case "$(status_dari "$H3")" in
          301|302|307|308) lolos "http staging → redirect https" ;;
          *) gagal "http staging → $(status_dari "$H3") (harap redirect https)" ;;
        esac ;;
      *) lewati "cek redirect http staging (base bukan https)" ;;
    esac
  fi
fi

echo ""
if [ "$GAGAL" -eq 0 ]; then echo "✅ VERIFIKASI LOLOS"; else echo "❌ VERIFIKASI GAGAL — lihat tanda ✗ di atas"; fi
exit "$GAGAL"
