#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REMOTE="${REMOTE:-serv}"
RDIR="${RDIR:-/home/serv/Projects/sozvon}"
APP_COMMIT="$(git -C "$ROOT" rev-parse --short HEAD)"
echo "[deploy] commit=$APP_COMMIT remote=$REMOTE:$RDIR"
rsync -az --exclude node_modules --exclude .env --exclude .git "$ROOT/" "$REMOTE:$RDIR/"
ssh "$REMOTE" "set -euo pipefail; cd $RDIR; mkdir -p data; docker compose exec -T app sh -lc 'touch /app/data/maintenance.on' 2>/dev/null || true; APP_COMMIT=$APP_COMMIT docker compose up -d --build; for i in \$(seq 1 30); do if curl -fsS http://127.0.0.1:18090/call/healthz >/tmp/sozvon-health.json; then break; fi; sleep 1; done; cat /tmp/sozvon-health.json; docker compose exec -T app sh -lc 'rm -f /app/data/maintenance.on'; echo; echo '[deploy] maintenance off'"
