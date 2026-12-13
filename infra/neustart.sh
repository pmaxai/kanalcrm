#!/usr/bin/env bash
# Aktualisiert und startet das KanalMax CRM auf der App-VM.
# Holt die aktuelle Konfiguration aus dem Repo und die neuesten Images aus der Registry.
set -euo pipefail

cd "$(dirname "$0")"

if [[ ! -f .env ]]; then
  echo "infra/.env fehlt. Vorlage: infra/.env.example" >&2
  exit 1
fi

git pull --ff-only
docker compose pull
docker compose up -d --remove-orphans --wait
docker image prune -f >/dev/null

docker compose ps
