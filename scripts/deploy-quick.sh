#!/bin/bash
set -e

# ============================================================
# Quick Deploy — run this after git pull on VPS
# ============================================================

echo "🚀 Deploying ARKXMotion Studio..."

cd "$(dirname "$0")/.."

# Install deps
echo "📦 Installing dependencies..."
npm install --production=false

# Browser Chromium untuk engine resmi Watermark Remover (menu) — gagal di
# sini tidak menggagalkan deploy (cleaner fallback ke pipeline lokal).
if [ -x ./node_modules/.bin/playwright ]; then
  echo "🌐 Memastikan browser Chromium engine watermark..."
  ./node_modules/.bin/playwright install chromium || echo "PERINGATAN: browser engine watermark gagal dipasang — cleaner fallback lokal"
fi

# Build frontend
echo "🔨 Building frontend..."
npm run build

# Create logs dir
mkdir -p logs

# Copy .env from parent if missing
if [ ! -f .env ] && [ -f ../.env ]; then
  cp ../.env .env
  echo "📋 Copied .env from parent directory"
fi

# Restart PM2 — dua proses: API (peran api) + worker latar (peran worker).
# Env peran eksplisit karena restart nama tidak membaca ecosystem.
echo "🔄 Restarting server..."
if pm2 describe arkxmotion > /dev/null 2>&1; then
  NODE_ENV=production PORT=6000 ARKX_PROCESS_ROLE=api pm2 restart arkxmotion --update-env
else
  pm2 start ecosystem.config.cjs --only arkxmotion
fi
if pm2 describe arkxmotion-worker > /dev/null 2>&1; then
  NODE_ENV=production ARKX_PROCESS_ROLE=worker pm2 restart arkxmotion-worker --update-env
else
  pm2 start ecosystem.config.cjs --only arkxmotion-worker
fi
pm2 save

# Reload nginx
echo "🌐 Reloading Nginx..."
nginx -t && systemctl reload nginx 2>/dev/null || true

echo ""
echo "✅ Deploy complete!"
echo "🌐 https://arkxmotion-studio.win"
echo "📊 pm2 monit"
echo "📋 pm2 logs arkxmotion"
