#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ ! -e .env ]; then
  umask 077
  printf 'SECRET_KEY=%s\nPOSTGRES_PASSWORD=%s\nDEMO_PASSWORD=%s\nPORT=8137\n' "$(openssl rand -hex 48)" "$(openssl rand -hex 24)" "$(openssl rand -hex 6)" > .env
fi
./access.sh
docker compose up -d --build --wait
