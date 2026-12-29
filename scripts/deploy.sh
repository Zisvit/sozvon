#!/usr/bin/env bash
set -euo pipefail

# Деплой Sozvon на prod (serv).
# По умолчанию: rsync + hot-update статики без рестарта (звонки не рвутся).
# --restart: полный rebuild+restart контейнера (нужен при изменениях server/lib/docker).
#
# Usage:
#   ./scripts/deploy.sh            # hot: только public/VERSION, без обрыва звонков
#   ./scripts/deploy.sh --restart  # полный рестарт (звонки переподключатся автоматически)

MODE="hot"
if [[ "${1:-}" == "--restart" ]]; then MODE="restart"; fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"

echo "==> rsync -> serv:~/Projects/sozvon (commit $COMMIT, mode=$MODE)"
rsync -az --exclude node_modules --exclude .env --exclude .git --exclude data --exclude backups --exclude '*.log' ./ serv:~/Projects/sozvon/
TMP_COMMIT="$(mktemp)"
trap 'rm -f "$TMP_COMMIT"' EXIT
printf '%s' "$COMMIT" > "$TMP_COMMIT"
rsync -az "$TMP_COMMIT" serv:~/Projects/sozvon/COMMIT

if [[ "$MODE" == "hot" ]]; then
  echo "==> hot update static files (no container restart, calls stay alive)"
  ssh serv "cd ~/Projects/sozvon && \
    docker compose cp app/public/. app:/app/app/public/ && \
    docker compose cp VERSION app:/app/VERSION && \
    docker compose cp COMMIT app:/app/COMMIT && \
    docker compose cp package.json app:/app/package.json && \
    docker compose exec -T app sh -lc 'echo ok'"
  echo "==> health"
  ssh serv "curl -fsS http://127.0.0.1:18090/call/healthz"
  echo
  echo "HOT deploy done (no restart). Клиентам достаточно Ctrl+F5 для нового UI; звонок не рвётся."
  exit 0
fi

echo "==> full restart (calls will auto-reconnect)"
ssh serv "cd ~/Projects/sozvon && \
  docker compose exec -T app sh -lc 'touch /app/data/maintenance.on' 2>/dev/null || true; \
  APP_COMMIT=$COMMIT docker compose up -d --build 2>&1 | tail -3; \
  for i in \$(seq 1 40); do if curl -fsS http://127.0.0.1:18090/call/healthz >/tmp/sozvon-health.json; then break; fi; sleep 1; done; \
  cat /tmp/sozvon-health.json; \
  docker compose exec -T app sh -lc 'rm -f /app/data/maintenance.on'; echo; echo maintenance-off"
echo "RESTART deploy done. Клиенты должны переподключиться автоматически."
