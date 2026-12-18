#!/bin/bash
# Перегенерация HTML первого экрана (главная, каталог, ЖК) и sitemap по свежим данным API.
# Вызывается сервисом синхронизации фидов после каждого прогона; можно запускать вручную.
# Нужны собранные apps/web/dist и apps/web/dist-ssr (их кладёт деплой фронтенда).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT/apps/web"
if [ ! -f dist-ssr/prerender-entry.mjs ] || [ ! -f dist/index.html ]; then
  echo "[prerender-web] нет dist или dist-ssr — пропуск"
  exit 0
fi
# Домен сайта: VITE_PUBLIC_SITE_URL → PUBLIC_SITE_URL → PUBLIC_SITE_URL из окружения API на сервере
# (/etc/yugaktsent/api.env, иначе .env проекта). Запасного адреса нет: пререндер со старым
# доменом вернул бы canonical/sitemap на адрес, который отдаёт 301 (переезд на www.ugakcent.ru).
read_env_value() { # файл ключ
  [ -r "$1" ] || return 0
  grep -E "^$2=" "$1" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true
}
SITE_URL="${VITE_PUBLIC_SITE_URL:-${PUBLIC_SITE_URL:-}}"
[ -n "$SITE_URL" ] || SITE_URL="$(read_env_value "${API_ENV_FILE:-/etc/yugaktsent/api.env}" PUBLIC_SITE_URL)"
[ -n "$SITE_URL" ] || SITE_URL="$(read_env_value "$ROOT/.env" PUBLIC_SITE_URL)"
SITE_URL="${SITE_URL%/}"
case "$SITE_URL" in
  https://*) ;;
  *)
    echo "[prerender-web] ОШИБКА: домен сайта не задан (VITE_PUBLIC_SITE_URL / PUBLIC_SITE_URL / ${API_ENV_FILE:-/etc/yugaktsent/api.env}) или не https: '${SITE_URL}'. Страницы не тронуты." >&2
    exit 1
    ;;
esac
export VITE_PUBLIC_SITE_URL="$SITE_URL"
echo "[prerender-web] домен: $VITE_PUBLIC_SITE_URL"
export VITE_DEFAULT_BRAND="${VITE_DEFAULT_BRAND:-Южный акцент}"
export VITE_DEFAULT_REGION_CODE="${VITE_DEFAULT_REGION_CODE:-anapa}"
export VITE_IMAGE_PROXY="${VITE_IMAGE_PROXY:-1}"
export VITE_IMAGE_PROXY_LOCAL="${VITE_IMAGE_PROXY_LOCAL:-1}"
export VITE_IMAGE_PROXY_SSK_RESIZE="${VITE_IMAGE_PROXY_SSK_RESIZE:-1}"
export PRERENDER_API_BASE="${PRERENDER_API_BASE:-http://127.0.0.1:3025/api/v1}"
exec timeout 300 node scripts/prerender-seo.mjs
