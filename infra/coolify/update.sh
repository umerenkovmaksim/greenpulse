#!/bin/bash
# Publish only GreenPulse to the existing Coolify project. Secrets stay in Coolify.
set -euo pipefail
cd "$(dirname "$0")/../.."
app=xlts1n4jrkjxzddu64ifpzz7
coolify app get "$app" --format json | python3 -c '
import json,sys
app=json.load(sys.stdin)
if app.get("name")!="greenpulse" or app.get("fqdn")!="https://greenpulse.umerenkov.dev":
    sys.exit("Проверьте контекст Coolify и адрес GreenPulse")'
recipe="$(python3 infra/coolify/build.py)"
if (( ${#recipe} > 96000 )); then
  echo "Размер Dockerfile превышает лимит передачи через Coolify. Проверьте список файлов." >&2
  exit 1
fi
encoded="$(printf '%s\n' "$recipe" | base64 | tr -d '\n')"
coolify app env update "$app" GP_API_CODE --value "$(python3 infra/coolify/build.py --app)" --build-time=true --runtime=false
coolify app env update "$app" GP_NPM_LOCK --value "$(python3 infra/coolify/build.py --lock)" --build-time=true --runtime=false
coolify app update "$app" --dockerfile "$encoded" --format json
coolify deploy uuid "$app" --format json
