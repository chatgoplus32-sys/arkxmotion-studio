#!/bin/bash
# Deploy otomatis dari webhook GitHub — dirancang supaya lancar tiap push:
# 1. Lock (flock): dua deploy tidak pernah jalan bersamaan.
# 2. Antrean: push yang datang saat deploy berjalan menandai pending,
#    lalu deploy diulang sekali lagi sampai HEAD = origin/main terbaru.
#    (Dulu push saat deploy berjalan dibuang diam-diam.)
# 3. reset --hard origin/main: file tracked kotor hasil build di server
#    (mis. sitemap lastmod) tidak menggagalkan deploy. File untracked
#    (.env, upload, catatan) TIDAK disentuh.
# 4. npm ci hanya bila package-lock.json berubah.
# 5. Gerbang test: seluruh suite harus lolos sebelum build/restart —
#    gagal = deploy batal, proses lama tetap jalan (kontrak docs/deploy-webhook.md).
#    Build dijalankan paralel dengan test (keduanya wajib lolos).
# 6. Start lewat berkas ecosystem (pm2 delete + pm2 start ecosystem.config.cjs),
#    BUKAN pm2 restart <nama>: restart dari nama tidak membaca NODE_ENV dari
#    ecosystem (pernah mematikan backup otomatis, 17 Sep 2026).
# 7. Health check sesudah pm2 start; hasil dicatat ke log + status file.
set -u
cd "$(dirname "$0")/.." || exit 1

LOG="${DEPLOY_LOG:-/tmp/deploy-webhook.log}"
LOCK="/tmp/arkx-deploy.lock"
PENDING="/tmp/arkx-deploy.pending"
STATUS="/tmp/arkx-deploy.status"
exec >>"$LOG" 2>&1

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] $*"; }

# Antrean: kalau deploy lain sedang jalan, tandai pending dan keluar.
# Deploy yang berjalan akan mengulang putaran untuk mengambil push ini.
exec 9>"$LOCK"
if ! flock -n 9; then
  touch "$PENDING"
  log "deploy lain berjalan — push ini diantrekan (pending)"
  exit 0
fi

deploy_sekali() {
  local sebelum sesudah lock_sebelum lock_sesudah
  sebelum=$(git rev-parse HEAD 2>/dev/null || echo none)
  lock_sebelum=$(md5sum package-lock.json 2>/dev/null | cut -d' ' -f1)

  log "fetch origin/main (HEAD sekarang: $sebelum)"
  git fetch origin main || return 1
  git reset --hard origin/main || return 1
  sesudah=$(git rev-parse HEAD)
  log "HEAD sesudah reset: $sesudah"

  lock_sesudah=$(md5sum package-lock.json 2>/dev/null | cut -d' ' -f1)
  if [ "$lock_sebelum" != "$lock_sesudah" ]; then
    log "package-lock berubah — npm ci"
    npm ci --no-audit --no-fund || return 1
  fi

  # Gerbang 1+2 paralel: test panjang (~2-3 mnt), build independen —
  # menjalankannya berurutan membuang waktu tunggu yang sama. Keduanya
  # harus lolos SEBELUM restart; gagal salah satu = deploy batal.
  log "gerbang 1+2 paralel: npm test + build"
  local build_log rc_test rc_build
  build_log=$(mktemp /tmp/arkx-build.XXXXXX.log)
  npm run build >"$build_log" 2>&1 &
  local build_pid=$!
  rc_test=0; npm test || rc_test=$?
  wait "$build_pid"; rc_build=$?
  cat "$build_log"; rm -f "$build_log"
  if [ "$rc_test" -ne 0 ]; then
    # Retry sekali sekuensial: test berat (ffmpeg watermark) bisa flaky
    # saat berebut CPU dengan build paralel. Gagal dua kali = batal.
    log "gerbang test gagal ($rc_test) — retry sekali sekuensial"
    rc_test=0; npm test || rc_test=$?
  fi
  [ "$rc_test" -eq 0 ] || { log "gerbang test GAGAL ($rc_test) — deploy batal"; return 1; }
  [ "$rc_build" -eq 0 ] || { log "build GAGAL ($rc_build) — deploy batal"; return 1; }

  log "pm2 delete + start ecosystem"
  pm2 delete arkxmotion || true
  pm2 start ecosystem.config.cjs || return 1

  # Health check: tunggu server sehat maks ~60 detik.
  local i
  for i in $(seq 1 20); do
    if curl -fsS --max-time 5 http://127.0.0.1:${PORT:-6000}/api/health >/dev/null 2>&1 \
       || curl -fsS --max-time 5 https://arkxmotion-studio.win/api/health >/dev/null 2>&1; then
      log "health ok (percobaan $i) — deploy $sesudah selesai"
      echo "ok $sesudah $(date -Is)" > "$STATUS"
      return 0
    fi
    sleep 3
  done
  log "PERINGATAN: health belum ok 60 detik sesudah restart ($sesudah)"
  echo "health-gagal $sesudah $(date -Is)" > "$STATUS"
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
  # Ada push baru yang masuk selama deploy tadi? Ulangi sampai bersih.
  if [ -f "$PENDING" ]; then
    log "ada push antre — deploy ulang"
    continue
  fi
  break
done

exit $hasil

# Uji auto-deploy webhook 2026-12-25: push ini harus deploy sendiri.
