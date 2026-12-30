#!/bin/bash
# Deploy otomatis dari webhook GitHub — cepat, dan setiap push dari mana pun
# pasti live tanpa nyangkut/tertinggal/gagal diam-diam. Antisipasi kegagalan:
# 1. Script menyalin dirinya ke /tmp lalu exec salinan itu: `git reset --hard`
#    yang memperbarui script ini di tengah jalan tidak merusak eksekusi bash
#    (bash membaca file script berdasarkan offset).
# 2. Lock flock + heartbeat + watchdog: dua deploy tidak pernah bersamaan.
#    Push saat deploy berjalan TIDAK keluar begitu saja (race lama: pending
#    tertinggal tanpa ada yang menjalankan) — ia menunggu lock, lalu
#    menjalankan putarannya sendiri (skip bila commit sudah live). Lock yang
#    dipegang proses macet (heartbeat basi) dibunuh watchdog, lock sembuh.
# 3. Antrean selalu commit terbaru: tiap putaran/percobaan fetch origin/main
#    terbaru (refspec paksa, anti "incorrect old value" balapan fetch) dan
#    skip bila sudah live — push beruntun tidak deploy commit lama.
# 4. Retry terbatas per tahap transient: fetch/reset 3x, npm ci 2x (kedua
#    tanpa prefer-offline), pm2 2x (+fallback pm2 start bila proses hilang),
#    deploy keseluruhan maks 3 percobaan backoff. Build/typecheck gagal
#    di-retry sekali (OOM sesaat), lalu berhenti jelas — bukan loop selamanya.
# 5. Build gagal = versi lama tetap jalan: build ke dist-next, swap hanya
#    sesudah semua gerbang lolos, disk di-reset balik ke commit live lama.
# 6. Health gagal = restart ulang sekali; masih gagal = rollback penuh
#    (commit lama + dist lama + npm ci bila lockfile beda + restart + health).
# 7. Status file atomik (tmp+mv) dan selalu akurat: berjalan/ok/gagal/
#    rollback-ok + tahap + percobaan; trap menulis status bila terhenti.
#    Kegagalan final = log jelas + alert webhook bila ALERT_WEBHOOK_URL ada.
# 8. Semua perintah eksternal dibungkus timeout: tidak ada tahap yang bisa
#    menggantung selamanya.
# 9. Blok Studio nginx repo di-merge ke vhost live tiap deploy (backup +
#    nginx -t + reload, pulihkan conf lama bila gagal; TLS/location live
#    lain tidak disentuh): conf live basi pernah melayani /studio/ statis
#    dengan CSP utama sampai tampilannya rusak, dan salin-utuh conf repo
#    gagal karena jalur berkas repo tidak ada di VPS.
# Build hanya yang perlu (diff): frontend=vite ke dist-next tanpa restart,
# backend=typecheck backend + pm2 restart, docs/test=tanpa build/restart,
# npm ci hanya bila package-lock.json berubah.
set -u

# --- Salin diri sendiri sebelum reset --hard bisa menimpa file ini ---
if [ -z "${ARKX_DEPLOY_COPIED:-}" ]; then
  script_abs="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
  cd "$(dirname "$0")/.." || exit 1
  salinan=$(mktemp /tmp/arkx-deploy-run.XXXXXX.sh) || exit 1
  cp "$script_abs" "$salinan" || exit 1
  ARKX_DEPLOY_COPIED=1 ARKX_DEPLOY_ROOT="$PWD" exec bash "$salinan" "$@"
fi
cd "${ARKX_DEPLOY_ROOT:-$(dirname "$0")/..}" || exit 1

LOG="${DEPLOY_LOG:-/tmp/deploy-webhook.log}"
LOCK="${DEPLOY_LOCK:-/tmp/arkx-deploy.lock}"
PENDING="${DEPLOY_PENDING:-/tmp/arkx-deploy.pending}"
STATUS="${DEPLOY_STATUS:-/tmp/arkx-deploy.status}"
HEARTBEAT="${DEPLOY_HEARTBEAT:-/tmp/arkx-deploy.heartbeat}"
HOLDER="${DEPLOY_HOLDER:-/tmp/arkx-deploy.holder}"
LOCK_WAIT="${DEPLOY_LOCK_WAIT:-1800}"        # maks menunggu deploy lain (detik)
HEARTBEAT_STALE="${DEPLOY_HEARTBEAT_STALE:-180}" # heartbeat basi = macet
MAX_PERCOBAAN="${DEPLOY_MAX_PERCOBAAN:-3}"
RETRY_DELAY="${DEPLOY_RETRY_DELAY:-5}"       # backoff dasar antar percobaan
HEALTH_TRIES="${DEPLOY_HEALTH_TRIES:-60}"    # x 0,5 detik
exec >>"$LOG" 2>&1

# Log jangan tumbuh tanpa batas di /tmp.
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 10485760 ]; then
  tail -c 2097152 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
  exec >>"$LOG" 2>&1
fi

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] $*"; }
sekarang_ms() { date +%s%3N; }

STAGE="mulai"
TARGET="?"
SEBELUM="none"
PERCOBAAN=0
STATUS_FINAL=0
HB_PID=""

# Status atomik: pembaca tidak pernah melihat file setengah tertulis.
status_tulis() {
  local tmp="$STATUS.tmp.$$"
  echo "$1" > "$tmp" && mv "$tmp" "$STATUS"
}

alert() {
  log "ALERT: $*"
  local url="${ALERT_WEBHOOK_URL:-}"
  if [ -z "$url" ] && [ -f .env ]; then
    url=$(grep -E '^ALERT_WEBHOOK_URL=' .env | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
  fi
  [ -n "$url" ] || return 0
  curl -fsS --max-time 5 -H 'Content-Type: application/json' \
    -d "{\"content\":\"🔴 Deploy arkxmotion-studio: $*\",\"text\":\"🔴 Deploy arkxmotion-studio: $*\"}" \
    "$url" >/dev/null 2>&1 || log "alert webhook gagal terkirim"
}

cleanup() {
  [ -n "$HB_PID" ] && kill "$HB_PID" 2>/dev/null
  if [ "$STATUS_FINAL" != 1 ]; then
    status_tulis "gagal $TARGET $(date -Is) tahap=$STAGE percobaan=$PERCOBAAN terhenti"
    log "deploy terhenti di tahap $STAGE (target $TARGET)"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# coba <maks> <jeda-detik> <perintah...>: retry terbatas tahap transient.
coba() {
  local maks=$1 jeda=$2 i
  shift 2
  for i in $(seq 1 "$maks"); do
    "$@" && return 0
    if [ "$i" -lt "$maks" ]; then
      log "tahap $STAGE gagal (percobaan $i/$maks) — ulangi dalam ${jeda}s: $*"
      sleep "$jeda"
      jeda=$((jeda * 2))
    fi
  done
  return 1
}

health_ok() {
  local tries=${1:-$HEALTH_TRIES} i
  for i in $(seq 1 "$tries"); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${PORT:-6000}/api/health/live" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

# Sinkronkan blok Studio nginx repo ke vhost LIVE setiap deploy — MERGE,
# bukan salin conf utuh. Sejarahnya dua arah: (1) conf live basi melayani
# /studio/ statis dari disk dengan CSP utama (style/skrip inline studio
# terblokir -> halaman putih, logo raksasa, panel diagnostik kosong; live
# 28 Des 2026) dan melewati gerbang Pro Node; (2) salin-utuh conf repo
# GAGAL di VPS karena conf repo menunjuk berkas yang tidak ada di sana
# (/etc/letsencrypt/options-ssl-nginx.conf, /etc/arkxmotion-studio/tls/*)
# sedangkan vhost live punya TLS letsencrypt + quic/http2 + snippet +
# location tambahan (nexabot/v1/absensi-staging/staging/webhook) yang
# tidak ada di repo — menimpanya utuh akan merusak yang sudah jalan.
# Jadi yang disinkronkan hanya blok bertanda ">>> ARKX STUDIO" ...
# "<<< ARKX STUDIO" dari conf repo: blok lama (bertanda maupun sisipan
# manual tanpa tanda) dibuang, blok repo disisipkan sebelum `location /`
# di server 443. TLS/location lain vhost live tidak disentuh sama sekali.
# Idempoten: hasil sama dengan vhost live -> tidak ada backup/reload.
# Beda -> backup, pasang kandidat, `nginx -t`, reload; gagal di tahap
# mana pun -> conf lama dipulihkan + reload ulang, fungsi return 1
# (pemanggil: gagal-lembut + alert, deploy aplikasi tetap jalan).
# Dilewati hanya bila conf tujuan tidak ada (dev/test, bukan VPS) atau conf
# repo tidak ada di commit ini (rollback ke commit lama).
sinkron_nginx() {
  local src="${NGINX_CONF_SRC:-nginx/arkxmotion-studio.conf}"
  local dst="${NGINX_CONF_DST:-/etc/nginx/sites-available/arkxmotion-studio}"
  local bin="${NGINX_BIN:-nginx}"
  if [ ! -f "$src" ]; then
    log "sinkron nginx dilewati: $src tidak ada di commit ini"
    return 0
  fi
  if [ ! -f "$dst" ] && [ -z "${NGINX_CONF_DST:-}" ]; then
    # Nama berkas conf live bisa beda dari tebakan baku (sites-enabled,
    # conf.d, nama lain): cari berkas yang benar-benar memuat vhost ini.
    local cari
    cari=$(grep -rl --exclude='*.bak-*' 'server_name arkxmotion-studio\.win' \
      /etc/nginx/sites-enabled /etc/nginx/conf.d /etc/nginx/sites-available \
      2>/dev/null | head -1)
    if [ -n "$cari" ]; then
      dst=$(readlink -f "$cari" 2>/dev/null || echo "$cari")
      log "conf nginx live ditemukan di $dst"
    fi
  fi
  if [ ! -f "$dst" ]; then
    log "sinkron nginx dilewati: $dst tidak ada (bukan VPS produksi)"
    return 0
  fi
  if ! command -v "$bin" >/dev/null 2>&1; then
    log "sinkron nginx GAGAL: binary $bin tidak ditemukan padahal $dst ada"
    return 1
  fi
  # Berkas sementara di /tmp: user deploy (arkxmotion) tidak punya hak
  # tulis /etc/nginx (permission denied 30 Des 2026); pemasangan ke conf
  # live lewat helper root terbatas di bawah.
  local blok kandidat
  blok=$(mktemp /tmp/arkx-nginx-blok.XXXXXX) || return 1
  kandidat=$(mktemp /tmp/arkx-nginx-kandidat.XXXXXX) || { rm -f "$blok"; return 1; }
  # Ambil blok Studio bertanda dari conf repo (penanda ikut terbawa supaya
  # jalan berikutnya mengenali + mengganti blok yang sama).
  if ! awk '/# >>> ARKX STUDIO/{f=1} f{print} /# <<< ARKX STUDIO/{f=0}' "$src" > "$blok" \
     || ! grep -q 'location \^~ /studio/' "$blok"; then
    log "sinkron nginx GAGAL: blok ARKX STUDIO tidak ditemukan utuh di $src"
    rm -f "$blok"
    return 1
  fi
  # Bangun kandidat dari vhost live: buang blok Studio lama (bertanda,
  # atau location /studio* sisipan manual tanpa tanda, dihitung kurungnya),
  # sisipkan blok repo sebelum `location / {` pertama sesudah listen 443.
  # Baris lain (TLS, snippet, location lain) disalin persis.
  if ! awk '
    FNR==NR { blok = blok $0 "\n"; next }
    skip_mark { if ($0 ~ /# <<< ARKX STUDIO/) skip_mark=0; next }
    /# >>> ARKX STUDIO/ { skip_mark=1; next }
    skip_loc {
      n=gsub(/\{/,"{"); m=gsub(/\}/,"}"); depth += n-m
      if (depth<=0) skip_loc=0
      next
    }
    /^[[:space:]]*location[[:space:]]+(=|\^~)?[[:space:]]*\/studio(\/index\.html|\/)?[[:space:]]*\{/ {
      n=gsub(/\{/,"{"); m=gsub(/\}/,"}"); depth=n-m
      if (depth>0) skip_loc=1
      next
    }
    /^[[:space:]]*server[[:space:]]*\{/ { seen443=0 }
    /^[[:space:]]*listen[[:space:]]+(\[::\]:)?443([[:space:];]|$)/ { seen443=1 }
    seen443 && !inserted && /^[[:space:]]*location[[:space:]]+\/[[:space:]]*\{/ {
      printf "%s", blok; inserted=1
    }
    { print }
    END { if (!inserted) exit 3 }
  ' "$blok" "$dst" > "$kandidat"; then
    log "sinkron nginx GAGAL: tidak ada location / di server 443 pada $dst — vhost live tidak diubah"
    rm -f "$blok" "$kandidat"
    return 1
  fi
  rm -f "$blok"
  if cmp -s "$kandidat" "$dst"; then
    log "blok Studio nginx sudah sama dengan repo"
    rm -f "$kandidat"
    return 0
  fi
  # Conf live di /etc/nginx tidak bisa ditulis user deploy, dan nginx -t
  # butuh baca kunci TLS + reload butuh root: serahkan pemasangan ke
  # helper root terbatas (sudoers NOPASSWD hanya helper ini; helper
  # memvalidasi kandidat, backup, nginx -t, reload, pulihkan bila gagal).
  if [ -x /usr/local/sbin/arkx-sinkron-nginx ] && [ ! -w "$(dirname "$dst")" ]; then
    log "blok Studio nginx beda — pasang lewat helper root terbatas"
    if timeout -k 5 60 sudo -n /usr/local/sbin/arkx-sinkron-nginx "$kandidat"; then
      log "blok Studio nginx tersinkron + reload ok"
      rm -f "$kandidat"
      return 0
    fi
    log "sinkron nginx GAGAL lewat helper root terbatas"
    rm -f "$kandidat"
    return 1
  fi
  local backup="$dst.bak-$(date +%Y%m%d%H%M%S)-$$"
  if ! cp "$dst" "$backup"; then
    log "sinkron nginx GAGAL: backup $dst tidak bisa dibuat"
    rm -f "$kandidat"
    return 1
  fi
  log "blok Studio nginx beda — pasang blok repo ke vhost live (backup: $backup)"
  if chmod 644 "$kandidat" && mv "$kandidat" "$dst" \
     && timeout -k 5 30 "$bin" -t \
     && { timeout -k 5 30 systemctl reload nginx 2>/dev/null \
          || timeout -k 5 30 "$bin" -s reload; }; then
    log "blok Studio nginx tersinkron + reload ok"
    return 0
  fi
  log "sinkron nginx GAGAL (pasang/-t/reload) — pulihkan conf lama dari $backup"
  rm -f "$kandidat"
  if cp "$backup" "$dst" && timeout -k 5 30 "$bin" -t; then
    timeout -k 5 30 systemctl reload nginx 2>/dev/null \
      || timeout -k 5 30 "$bin" -s reload || true
    log "conf nginx lama dipulihkan"
  else
    log "PERINGATAN: pemulihan conf nginx lama pun gagal — cek nginx di VPS sekarang"
  fi
  return 1
}

pm2_nyalakan() {
  # Dua proses: API (arkxmotion, peran api) + worker latar
  # (arkxmotion-worker, peran worker). API dinyalakan DULU dengan peran api
  # supaya worker berat berhenti dari proses HTTP sebelum proses worker
  # mulai — tidak ada jendela worker dobel.
  # Env peran/NODE_ENV/PORT diberikan eksplisit: restart lewat nama proses
  # tidak membaca ecosystem.config.cjs, dan proses lama (sebelum pemisahan)
  # belum punya ARKX_PROCESS_ROLE — tanpa ini API tetap peran 'all' dan
  # worker jalan dobel. Bila proses hilang dari pm2 (crash/terhapus/belum
  # pernah ada, mis. worker pertama kali dipasang), start dari ecosystem.
  timeout -k 5 60 env NODE_ENV=production PORT=6000 ARKX_PROCESS_ROLE=api \
      pm2 restart arkxmotion --update-env 2>/dev/null \
    || timeout -k 5 60 pm2 start ecosystem.config.cjs --only arkxmotion \
    || return 1
  if grep -q 'arkxmotion-worker' ecosystem.config.cjs 2>/dev/null; then
    timeout -k 5 60 env NODE_ENV=production ARKX_PROCESS_ROLE=worker \
        pm2 restart arkxmotion-worker --update-env 2>/dev/null \
      || timeout -k 5 60 pm2 start ecosystem.config.cjs --only arkxmotion-worker \
      || return 1
    # Health HTTP hanya membuktikan API; worker yang langsung mati tidak
    # boleh lolos diam-diam (antrean berhenti tanpa ada yang tahu).
    local worker_pid
    worker_pid=$(timeout -k 5 30 pm2 pid arkxmotion-worker 2>/dev/null | head -1 | tr -d '[:space:]')
    if [ -z "$worker_pid" ] || [ "$worker_pid" = "0" ]; then
      log "proses arkxmotion-worker tidak hidup sesudah start/restart"
      return 1
    fi
    log "arkxmotion-worker hidup (pid $worker_pid)"
  else
    # Rollback ke commit lama yang belum mengenal proses worker: hapus
    # proses worker supaya tidak crash-loop menjalankan server/worker.ts
    # yang sudah tidak ada di disk, dan worker kembali jalan di proses API
    # versi lama (peran default 'all').
    timeout -k 5 60 pm2 delete arkxmotion-worker >/dev/null 2>&1 || true
  fi
}

# Browser Chromium untuk engine resmi Watermark Remover (menu) di cleaner
# server. Kegagalan di sini TIDAK menggagalkan deploy: cleaner otomatis
# fallback ke pipeline lokal bila browser/engine tidak tersedia.
pasang_browser_engine_watermark() {
  if [ -x ./node_modules/.bin/playwright ]; then
    log "Memastikan browser Chromium untuk engine watermark…"
    timeout -k 10 900 ./node_modules/.bin/playwright install chromium \
      || log "PERINGATAN: browser engine watermark gagal dipasang — cleaner fallback lokal"
  fi
}

npm_ci() {
  STAGE="npm-ci"
  log "package-lock berubah — npm ci"
  # NODE_ENV=development wajib: script ini di-spawn route deployWebhook di
  # dalam aplikasi yang env-nya NODE_ENV=production — npm ci dengan
  # NODE_ENV=production melewatkan SELURUH devDependencies (vite/tsc
  # hilang, build gagal MODULE_NOT_FOUND; live 26 Des 2026 target 1e4fb5c9).
  if timeout -k 10 900 env NODE_ENV=development npm ci --no-audit --no-fund --prefer-offline; then
    pasang_browser_engine_watermark
    return 0
  fi
  log "npm ci gagal — ulangi tanpa prefer-offline"
  sleep "$RETRY_DELAY"
  if timeout -k 10 900 env NODE_ENV=development npm ci --no-audit --no-fund; then
    pasang_browser_engine_watermark
    return 0
  fi
  return 1
}

# Kembalikan disk ke commit live lama (build gagal: versi lama tetap jalan,
# file di disk konsisten dengan proses yang berjalan).
disk_balikin() {
  rm -rf dist-next
  if [ "$SEBELUM" != "none" ] && [ "$(git rev-parse HEAD 2>/dev/null)" != "$SEBELUM" ]; then
    log "disk dikembalikan ke commit live lama $SEBELUM"
    coba 3 2 timeout -k 5 60 git reset --hard "$SEBELUM" || \
      log "PERINGATAN: reset balik ke $SEBELUM gagal — deploy berikut akan memperbaikinya"
  fi
}

# Rollback penuh sesudah health gagal: commit lama + dist lama + restart.
rollback() {
  STAGE="rollback"
  log "ROLLBACK ke $SEBELUM (target gagal $TARGET)"
  local lock_gagal lock_lama
  lock_gagal=$(md5sum package-lock.json 2>/dev/null | cut -d' ' -f1)
  if [ "$SEBELUM" != "none" ]; then
    coba 3 2 timeout -k 5 60 git reset --hard "$SEBELUM" || return 1
  fi
  if [ -d dist-old ]; then
    rm -rf dist-gagal
    [ -d dist ] && mv dist dist-gagal
    mv dist-old dist || return 1
    rm -rf dist-gagal
  fi
  lock_lama=$(md5sum package-lock.json 2>/dev/null | cut -d' ' -f1)
  if [ "$lock_gagal" != "$lock_lama" ]; then
    npm_ci || log "PERINGATAN: npm ci rollback gagal — lanjut restart versi lama"
  fi
  coba 2 3 pm2_nyalakan || return 1
  health_ok && return 0
  log "health rollback pun belum ok — restart ulang sekali lagi"
  coba 2 3 pm2_nyalakan || return 1
  health_ok
}

# Return: 0 live, 1 gagal transient (boleh retry), 2 gagal final (berhenti).
deploy_sekali() {
  local mulai lock_sebelum lock_sesudah berubah
  local perlu_frontend=0 perlu_restart=0 perlu_cek_backend=0
  mulai=$(sekarang_ms)
  SEBELUM=$(git rev-parse HEAD 2>/dev/null || echo none)
  lock_sebelum=$(md5sum package-lock.json 2>/dev/null | cut -d' ' -f1)

  # Pemulihan sisa deploy yang terhenti di tengah swap dist.
  if [ ! -d dist ] && [ -d dist-old ]; then
    log "dist hilang tapi dist-old ada (deploy terhenti) — pulihkan dist-old"
    mv dist-old dist
  fi
  rm -rf dist-next

  STAGE="fetch"
  status_tulis "berjalan ? $(date -Is) tahap=fetch percobaan=$PERCOBAAN"
  # Refspec paksa: balapan fetch tidak lagi gagal "incorrect old value".
  coba 3 2 timeout -k 5 60 git fetch --no-tags origin \
    +refs/heads/main:refs/remotes/origin/main || return 1
  TARGET=$(git rev-parse origin/main)

  # Push antre yang commit-nya sudah termasuk deploy sebelumnya: selesai.
  if [ "$SEBELUM" = "$TARGET" ] && [ -f dist/index.html ] \
     && grep -q "^ok $TARGET " "$STATUS" 2>/dev/null; then
    log "sudah live di $TARGET — deploy dilewati (push tergabung)"
    status_tulis "ok $TARGET $(date -Is) 0ms tergabung"
    return 0
  fi

  # Klasifikasi perubahan; diff gagal (history lompat) = anggap semua.
  if [ "$SEBELUM" != "none" ] && berubah=$(git diff --name-only "$SEBELUM" "$TARGET" 2>/dev/null); then
    local f
    while IFS= read -r f; do
      [ -z "$f" ] && continue
      case "$f" in
        src/*|public/*|index.html|vite.config.*|vite-plugin*|tailwind.config.*|postcss.config.*)
          perlu_frontend=1 ;;
        server/*)
          perlu_restart=1; perlu_cek_backend=1 ;;
        shared/*|package.json|package-lock.json|tsconfig*.json)
          perlu_frontend=1; perlu_restart=1; perlu_cek_backend=1 ;;
        ecosystem.config.cjs|scripts/*)
          perlu_restart=1 ;;
        nginx/*)
          # Conf nginx disinkronkan sinkron_nginx di bawah; tidak perlu
          # build frontend/restart hanya karena conf berubah.
          ;;
        docs/*|test/*|*.md|.gitignore)
          ;;
        *)
          perlu_frontend=1; perlu_restart=1; perlu_cek_backend=1 ;;
      esac
    done <<< "$berubah"
  else
    perlu_frontend=1; perlu_restart=1; perlu_cek_backend=1
  fi
  [ -f dist/index.html ] || perlu_frontend=1

  STAGE="reset"
  status_tulis "berjalan $TARGET $(date -Is) tahap=reset percobaan=$PERCOBAAN"
  coba 3 2 timeout -k 5 60 git reset --hard origin/main || return 1
  log "deploy $SEBELUM -> $TARGET percobaan $PERCOBAAN (frontend=$perlu_frontend restart=$perlu_restart cek_backend=$perlu_cek_backend)"

  # Conf nginx disinkronkan sebelum build/swap: conf repo yang baru
  # mem-proxy /studio/ ke Node versi yang sedang jalan pun sudah benar.
  # Kegagalan sinkron TIDAK membatalkan deploy aplikasi (conf lama sudah
  # dipulihkan sinkron_nginx; memblokir semua deploy member gara-gara
  # nginx lebih buruk), tapi diteriakkan lewat log + alert supaya drift
  # conf tidak diam-diam bertahan seperti kejadian 28 Des 2026.
  STAGE="nginx"
  status_tulis "berjalan $TARGET $(date -Is) tahap=nginx percobaan=$PERCOBAAN"
  if ! sinkron_nginx; then
    log "PERINGATAN: sinkron conf nginx gagal — deploy aplikasi lanjut, conf live masih versi lama"
    alert "sinkron conf nginx gagal di deploy $TARGET — conf live masih basi, /studio/ bisa tampil rusak, cek log deploy + nginx -T di VPS"
  fi

  lock_sesudah=$(md5sum package-lock.json 2>/dev/null | cut -d' ' -f1)
  # Lock sama saja belum tentu node_modules utuh: npm ci percobaan sebelumnya
  # yang gagal di tengah meninggalkan node_modules setengah jadi — binary
  # vite/tsc hilang membuat build-frontend gagal MODULE_NOT_FOUND dan retry
  # kedua ikut gagal karena ci dilewati (live 26 Des 2026, target 1e4fb5c9).
  if [ "$lock_sebelum" != "$lock_sesudah" ] || [ ! -x node_modules/.bin/vite ] || [ ! -x node_modules/.bin/tsc ]; then
    if ! npm_ci; then
      disk_balikin
      return 1
    fi
  fi

  # Backend typecheck jalan paralel dengan build frontend.
  local pid_cek=""
  if [ "$perlu_cek_backend" = 1 ]; then
    timeout -k 10 300 ./node_modules/.bin/tsc -p tsconfig.backend.json &
    pid_cek=$!
  fi

  if [ "$perlu_frontend" = 1 ]; then
    STAGE="build-frontend"
    status_tulis "berjalan $TARGET $(date -Is) tahap=build-frontend percobaan=$PERCOBAAN"
    log "vite build -> dist-next"
    if ! timeout -k 10 300 ./node_modules/.bin/vite build --outDir dist-next; then
      [ -n "$pid_cek" ] && wait "$pid_cek"
      log "build frontend GAGAL — versi lama tetap jalan"
      disk_balikin
      # Retry sekali untuk OOM sesaat; kedua kali = final.
      [ "$PERCOBAAN" -lt 2 ] && return 1 || return 2
    fi
    timeout -k 5 60 node scripts/update-sitemap.mjs dist-next || true
  fi

  if [ -n "$pid_cek" ]; then
    STAGE="typecheck-backend"
    if ! wait "$pid_cek"; then
      log "typecheck backend GAGAL — deploy dibatalkan, versi lama tetap jalan"
      disk_balikin
      [ "$PERCOBAAN" -lt 2 ] && return 1 || return 2
    fi
  fi

  # Swap dist sesudah semua gerbang lolos. dist-old DIPERTAHANKAN sampai
  # health ok supaya rollback bisa mengembalikan frontend lama persis.
  if [ "$perlu_frontend" = 1 ]; then
    STAGE="swap-dist"
    rm -rf dist-old
    [ -d dist ] && mv dist dist-old
    if ! mv dist-next dist; then
      [ -d dist-old ] && mv dist-old dist
      disk_balikin
      return 1
    fi
  fi

  if [ "$perlu_restart" = 1 ]; then
    STAGE="restart"
    status_tulis "berjalan $TARGET $(date -Is) tahap=restart percobaan=$PERCOBAAN"
    log "pm2 restart arkxmotion (api) + arkxmotion-worker (worker)"
    if ! coba 2 3 pm2_nyalakan; then
      log "pm2 restart GAGAL"
      rollback && status_tulis "rollback-ok $SEBELUM $(date -Is) target-gagal=$TARGET tahap=restart"
      return 1
    fi
  else
    log "tanpa restart (frontend/docs saja, statis dari disk)"
  fi

  STAGE="health"
  status_tulis "berjalan $TARGET $(date -Is) tahap=health percobaan=$PERCOBAAN"
  if ! health_ok; then
    log "health belum ok — restart ulang sekali"
    coba 2 3 pm2_nyalakan
    if ! health_ok; then
      log "health tetap gagal sesudah restart ulang ($TARGET)"
      if rollback; then
        status_tulis "rollback-ok $SEBELUM $(date -Is) target-gagal=$TARGET tahap=health"
        alert "health gagal di $TARGET — sudah rollback ke $SEBELUM, versi lama live"
      else
        status_tulis "gagal $TARGET $(date -Is) tahap=health rollback-gagal"
        alert "health gagal di $TARGET DAN rollback ke $SEBELUM gagal — cek server sekarang"
      fi
      # Commit yang sama akan crash lagi: jangan retry, status jelas.
      return 2
    fi
  fi

  rm -rf dist-old
  local durasi=$(( $(sekarang_ms) - mulai ))
  log "health ok — deploy $TARGET selesai dalam ${durasi}ms (percobaan $PERCOBAAN)"
  status_tulis "ok $TARGET $(date -Is) ${durasi}ms percobaan=$PERCOBAAN"
  return 0
}

# --- Lock + antrean yang tidak pernah tertinggal ---
exec 9>"$LOCK"
if ! flock -n 9; then
  touch "$PENDING"
  log "deploy lain berjalan — push ini antre menunggu lock (tidak dibuang)"
  menunggu=0
  while ! flock -w 5 9; do
    menunggu=$((menunggu + 5))
    # Watchdog lock basi: pemegang lock macet (heartbeat basi + proses tua)
    # dibunuh supaya antrean sembuh sendiri, bukan nyangkut selamanya.
    holder_pid=$(cut -d' ' -f1 "$HOLDER" 2>/dev/null)
    holder_mulai=$(cut -d' ' -f2 "$HOLDER" 2>/dev/null)
    hb_mtime=$(stat -c %Y "$HEARTBEAT" 2>/dev/null || echo 0)
    kini=$(date +%s)
    if [ -n "${holder_pid:-}" ] && [ "$holder_pid" != "$$" ] \
       && [ $((kini - hb_mtime)) -gt "$HEARTBEAT_STALE" ] \
       && [ $((kini - ${holder_mulai:-kini})) -gt "$HEARTBEAT_STALE" ] \
       && kill -0 "$holder_pid" 2>/dev/null; then
      log "WATCHDOG: deploy pid $holder_pid macet (heartbeat basi $((kini - hb_mtime))s) — bunuh, lock disembuhkan"
      kill -TERM -- "-$holder_pid" 2>/dev/null || kill -TERM "$holder_pid" 2>/dev/null
      sleep 3
      kill -KILL -- "-$holder_pid" 2>/dev/null || kill -KILL "$holder_pid" 2>/dev/null
    fi
    if [ "$menunggu" -ge "$LOCK_WAIT" ]; then
      STATUS_FINAL=1
      status_tulis "gagal ? $(date -Is) tahap=lock-timeout menunggu=${menunggu}s"
      alert "deploy antre ${menunggu}s tidak dapat lock — push belum live, cek server"
      log "menunggu lock ${menunggu}s menyerah — status gagal dicatat, tidak diam-diam"
      exit 1
    fi
  done
  log "lock didapat sesudah antre ${menunggu}s — cek commit terbaru"
fi

echo "$$ $(date +%s)" > "$HOLDER"
touch "$HEARTBEAT"
( while :; do touch "$HEARTBEAT" 2>/dev/null; sleep 5; done ) &
HB_PID=$!

hasil=1
while :; do
  rm -f "$PENDING"
  PERCOBAAN=0
  while [ "$PERCOBAAN" -lt "$MAX_PERCOBAAN" ]; do
    PERCOBAAN=$((PERCOBAAN + 1))
    deploy_sekali
    kode=$?
    if [ "$kode" = 0 ]; then
      hasil=0
      break
    fi
    hasil=1
    if [ "$kode" = 2 ]; then
      log "deploy GAGAL FINAL tahap $STAGE target $TARGET — tidak di-retry lagi"
      break
    fi
    if [ "$PERCOBAAN" -lt "$MAX_PERCOBAAN" ]; then
      jeda=$((RETRY_DELAY * PERCOBAAN))
      log "deploy gagal tahap $STAGE — retry percobaan $((PERCOBAAN + 1))/$MAX_PERCOBAAN dalam ${jeda}s (fetch commit terbaru lagi)"
      status_tulis "berjalan $TARGET $(date -Is) tahap=$STAGE percobaan=$PERCOBAAN retry-dalam=${jeda}s"
      sleep "$jeda"
    fi
  done
  if [ "$hasil" != 0 ]; then
    # Status rollback-ok yang sudah ditulis tidak ditimpa status gagal generik.
    if ! grep -q "^rollback-ok " "$STATUS" 2>/dev/null; then
      status_tulis "gagal $TARGET $(date -Is) tahap=$STAGE percobaan=$PERCOBAAN"
    fi
    if grep -q "^rollback-ok " "$STATUS" 2>/dev/null; then
      alert "deploy GAGAL target $TARGET tahap $STAGE — rollback berhasil, versi lama live, push belum live"
    elif grep -q "rollback-gagal" "$STATUS" 2>/dev/null; then
      alert "deploy GAGAL target $TARGET tahap $STAGE DAN rollback gagal — cek server sekarang"
    else
      alert "deploy GAGAL target $TARGET tahap $STAGE sesudah $PERCOBAAN percobaan — versi lama tetap jalan, push belum live"
    fi
    log "deploy GAGAL — status + alert dicatat, versi lama tetap jalan"
  fi
  # Push baru masuk selama deploy tadi? Putaran berikut fetch commit terbaru
  # dan skip sendiri bila sudah live. Push yang masuk sesudah cek ini
  # menunggu lock di prosesnya sendiri, jadi tidak pernah tertinggal.
  if [ -f "$PENDING" ]; then
    log "ada push antre — cek commit terbaru"
    continue
  fi
  break
done

STATUS_FINAL=1
exit $hasil
