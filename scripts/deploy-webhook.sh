#!/bin/bash
# Deploy otomatis dari webhook GitHub — cepat + lancar tiap push:
# 1. Lock (flock): dua deploy tidak pernah jalan bersamaan.
# 2. Antrean digabung: push saat deploy berjalan menandai pending; putaran
#    berikut fetch origin/main terbaru dan SKIP bila commit itu sudah live
#    (push beruntun tidak deploy tiap commit lama, cukup yang terbaru).
# 3. reset --hard origin/main: file tracked kotor hasil build di server
#    tidak menggagalkan deploy. File untracked (.env, upload) tidak disentuh.
# 4. Build hanya yang perlu, dari diff commit lama -> baru:
#    - frontend berubah: vite build saja (~4 dtk; tsc frontend ~47 dtk
#      dilewati di deploy, gerbang typecheck/test di sebelum push) ke
#      dist-next lalu swap, tanpa restart (statis dilayani dari disk).
#    - backend berubah: typecheck backend saja (~11 dtk), paralel dengan
#      vite bila dua-duanya berubah, lalu pm2 restart.
#    - docs/test saja: tanpa build, tanpa restart.
#    - npm ci hanya bila package-lock.json berubah.
# 5. Health check ringkas /api/health/live lokal, poll 0,5 detik.
set -u
cd "$(dirname "$0")/.." || exit 1

LOG="${DEPLOY_LOG:-/tmp/deploy-webhook.log}"
LOCK="/tmp/arkx-deploy.lock"
PENDING="/tmp/arkx-deploy.pending"
STATUS="/tmp/arkx-deploy.status"
exec >>"$LOG" 2>&1

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] $*"; }
sekarang_ms() { date +%s%3N; }

# Antrean: kalau deploy lain sedang jalan, tandai pending dan keluar.
# Deploy yang berjalan akan mengulang putaran untuk mengambil push ini.
exec 9>"$LOCK"
if ! flock -n 9; then
  touch "$PENDING"
  log "deploy lain berjalan — push ini diantrekan (pending)"
  exit 0
fi

deploy_sekali() {
  local mulai sebelum target lock_sebelum lock_sesudah berubah
  local perlu_frontend=0 perlu_restart=0 perlu_cek_backend=0
  mulai=$(sekarang_ms)
  sebelum=$(git rev-parse HEAD 2>/dev/null || echo none)
  lock_sebelum=$(md5sum package-lock.json 2>/dev/null | cut -d' ' -f1)

  git fetch --no-tags origin main || return 1
  target=$(git rev-parse origin/main)

  # Push antre yang commit-nya sudah termasuk deploy sebelumnya: selesai.
  if [ "$sebelum" = "$target" ] && [ -f dist/index.html ] \
     && grep -q "^ok $target " "$STATUS" 2>/dev/null; then
    log "sudah live di $target — deploy dilewati (push tergabung)"
    return 0
  fi

  # Klasifikasi perubahan; diff gagal (history lompat) = anggap semua.
  if [ "$sebelum" != "none" ] && berubah=$(git diff --name-only "$sebelum" "$target" 2>/dev/null); then
    local f
    while IFS= read -r f; do
      [ -z "$f" ] && continue
      case "$f" in
        src/*|public/*|index.html|vite.config.*|vite-plugin*|tailwind.config.*|postcss.config.*)
          perlu_frontend=1 ;;
        server/*|api/*)
          perlu_restart=1; perlu_cek_backend=1 ;;
        shared/*|package.json|package-lock.json|tsconfig*.json)
          perlu_frontend=1; perlu_restart=1; perlu_cek_backend=1 ;;
        ecosystem.config.cjs|scripts/*)
          perlu_restart=1 ;;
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

  git reset --hard origin/main || return 1
  log "deploy $sebelum -> $target (frontend=$perlu_frontend restart=$perlu_restart cek_backend=$perlu_cek_backend)"

  lock_sesudah=$(md5sum package-lock.json 2>/dev/null | cut -d' ' -f1)
  if [ "$lock_sebelum" != "$lock_sesudah" ]; then
    log "package-lock berubah — npm ci"
    npm ci --no-audit --no-fund --prefer-offline || return 1
  fi

  # Backend typecheck jalan paralel dengan build frontend.
  local pid_cek=""
  if [ "$perlu_cek_backend" = 1 ]; then
    ./node_modules/.bin/tsc -p tsconfig.backend.json &
    pid_cek=$!
  fi

  if [ "$perlu_frontend" = 1 ]; then
    log "vite build -> dist-next"
    rm -rf dist-next
    if ! ./node_modules/.bin/vite build --outDir dist-next; then
      [ -n "$pid_cek" ] && wait "$pid_cek"
      rm -rf dist-next
      return 1
    fi
    node scripts/update-sitemap.mjs dist-next || true
  fi

  if [ -n "$pid_cek" ]; then
    if ! wait "$pid_cek"; then
      log "typecheck backend GAGAL — deploy dibatalkan, versi lama tetap jalan"
      rm -rf dist-next
      return 1
    fi
  fi

  # Swap dist sesudah semua gerbang lolos: nyaris atomik, tanpa jendela
  # dist kosong selama build.
  if [ "$perlu_frontend" = 1 ]; then
    rm -rf dist-old
    [ -d dist ] && mv dist dist-old
    mv dist-next dist || return 1
    rm -rf dist-old
  fi

  if [ "$perlu_restart" = 1 ]; then
    log "pm2 restart arkxmotion"
    pm2 restart arkxmotion --update-env || return 1
  else
    log "tanpa restart (frontend/docs saja, statis dari disk)"
  fi

  # Health check ringkas: liveness lokal saja (bukan /api/health dalam
  # yang menyentuh upstream), poll rapat maks ~30 detik.
  local i
  for i in $(seq 1 60); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${PORT:-6000}/api/health/live" >/dev/null 2>&1; then
      local durasi=$(( $(sekarang_ms) - mulai ))
      log "health ok (percobaan $i) — deploy $target selesai dalam ${durasi}ms"
      echo "ok $target $(date -Is) ${durasi}ms" > "$STATUS"
      return 0
    fi
    sleep 0.5
  done
  log "PERINGATAN: health belum ok 30 detik sesudah restart ($target)"
  echo "health-gagal $target $(date -Is)" > "$STATUS"
  return 1
}

while :; do
  rm -f "$PENDING"
  if deploy_sekali; then
    hasil=0
  else
    hasil=1
    log "deploy GAGAL — lihat log di atas"
    echo "gagal $(git rev-parse HEAD 2>/dev/null) $(date -Is)" > "$STATUS"
  fi
  # Ada push baru yang masuk selama deploy tadi? Ulangi; putaran berikut
  # fetch commit terbaru dan skip sendiri bila sudah live.
  if [ -f "$PENDING" ]; then
    log "ada push antre — cek commit terbaru"
    continue
  fi
  break
done

exit $hasil
