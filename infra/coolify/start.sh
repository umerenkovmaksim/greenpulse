#!/bin/bash
set -eu
python manage.py migrate --noinput
python manage.py collectstatic --noinput
python manage.py seed_demo
# Keep the broker and all back-end sockets private to this container.
mosquitto -c /app/broker.conf &
broker=$!
python manage.py simulate &
sim=$!
python manage.py telemetry &
receiver=$!
gunicorn --bind 127.0.0.1:8000 --workers 2 config.wsgi:application &
api=$!
nginx -c /app/web.conf -g 'daemon off;' &
web=$!
shutdown() {
  trap - TERM INT EXIT
  kill "$web" "$api" "$receiver" "$sim" "$broker" 2>/dev/null || true
  wait || true
}
trap shutdown TERM INT EXIT
wait -n
exit 1
