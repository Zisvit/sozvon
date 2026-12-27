#!/usr/bin/env bash
set -euo pipefail
REMOTE="${REMOTE:-serv}"
RDIR="${RDIR:-/home/serv/Projects/sozvon}"
OUT="${1:-$HOME/sozvon-backups/$(date +%F_%H%M%S)}"
mkdir -p "$OUT"
ssh "$REMOTE" "cd $RDIR && tar -czf - --exclude=node_modules --exclude=.git data .env docker-compose.yml Caddyfile.livekit 2>/dev/null || tar -czf - --exclude=node_modules --exclude=.git data .env docker-compose.yml" > "$OUT/sozvon-prod.tar.gz"
cp -a "$PWD" "$OUT/repo-snapshot" 2>/dev/null || true
echo "backup: $OUT"
