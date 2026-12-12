#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
{
  echo "Микроклимат · локальная демонстрация"
  echo "http://127.0.0.1:$(sed -n 's/^PORT=//p' .env)"
  echo "Администратор — admin"
  echo "Оператор — operator"
  echo "Наблюдатель — observer"
  sed -n 's/^DEMO_PASSWORD=/Общий начальный пароль — /p' .env
  echo "Используйте разные профили браузера для одновременного входа."
} > demo-access.txt
