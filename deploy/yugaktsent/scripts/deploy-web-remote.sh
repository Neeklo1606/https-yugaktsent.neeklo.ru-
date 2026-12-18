#!/bin/bash
# Выкладка фронтенда Южный акцент на общий сервер (без deploy-full.sh — он пересобирает всё на месте).
# Собирает сайт и SSR локально с боевыми флагами, заливает в dist.new / dist-ssr.new, переносит
# старые файлы ассетов (чтобы открытые вкладки не ловили 404 на чанках), меняет папки местами,
# кладёт свежий spa-template.html и перегенерирует первый экран (пререндер) по данным API.
#
# Запуск из корня репозитория: deploy/yugaktsent/scripts/deploy-web-remote.sh
#
# До сборки скрипт сам проверяет правила деплоя и отказывается выкладывать, если:
#  1) есть незакоммиченные изменения;
#  2) текущая ветка не main или HEAD не совпадает с origin/main (не запушен / не забраны чужие коммиты);
#  3) код на сервере расходится с локальной историей: на сервере коммит, которого нет локально,
#     или файлы правили прямо на сервере. Каждый отслеживаемый git файл сервера (без node_modules,
#     dist, .env) сверяется по sha256 с коммитом, на котором стоит сервер; расходящиеся и лишние
#     файлы скачиваются в ../server-snapshot-<время> рядом с репозиторием.
# При расхождении — остановка с перечнем файлов; серверную версию забрать отдельным коммитом
# «Снимок сервера…», свои правки положить сверху, запушить и запустить скрипт снова.
set -euo pipefail
HOST="${DEPLOY_HOST:-root@31.192.111.33}"
SERVER_ROOT="${DEPLOY_DIR:-/var/www/yugaktsent.neeklo.ru}"
REMOTE="$SERVER_ROOT/apps/web"
# git на сервере — от владельца репозитория (у root «dubious ownership»)
SERVER_GIT="${DEPLOY_SERVER_GIT:-sudo -u admin git}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-main}"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
TS="$(date +%Y%m%d-%H%M%S)"

stop() { echo "" >&2; echo "✗ Выкладка остановлена: $1" >&2; shift; for line in "$@"; do echo "  $line" >&2; done; exit 1; }

# ── 1. Всё закоммичено ──────────────────────────────────────────────────────
if [ -n "$(git -C "$ROOT" status --porcelain)" ]; then
  stop "есть незакоммиченные изменения." "git -C \"$ROOT\" status — закоммитьте (без .env и ключей) и запушьте."
fi

# ── 2. Ветка main и HEAD запушен в origin ───────────────────────────────────
BRANCH="$(git -C "$ROOT" rev-parse --abbrev-ref HEAD)"
if [ "$BRANCH" != "$DEPLOY_BRANCH" ]; then
  stop "текущая ветка «$BRANCH», выкладывать можно только из «$DEPLOY_BRANCH»." \
    "Слейте ветку в $DEPLOY_BRANCH, запушьте и запустите выкладку из $DEPLOY_BRANCH."
fi
echo "→ Забираю origin/$DEPLOY_BRANCH…"
git -C "$ROOT" fetch --quiet origin "$DEPLOY_BRANCH" || stop "не удалось получить origin/$DEPLOY_BRANCH (доступ к GitHub?)." "Проверьте ssh-алиас github-letoceiling в ~/.ssh/config."
LOCAL_HEAD="$(git -C "$ROOT" rev-parse HEAD)"
ORIGIN_HEAD="$(git -C "$ROOT" rev-parse "origin/$DEPLOY_BRANCH")"
if [ "$LOCAL_HEAD" != "$ORIGIN_HEAD" ]; then
  if git -C "$ROOT" merge-base --is-ancestor "$ORIGIN_HEAD" "$LOCAL_HEAD"; then
    stop "HEAD ${LOCAL_HEAD:0:9} не запушен в origin/$DEPLOY_BRANCH (${ORIGIN_HEAD:0:9})." "git push origin $DEPLOY_BRANCH"
  elif git -C "$ROOT" merge-base --is-ancestor "$LOCAL_HEAD" "$ORIGIN_HEAD"; then
    stop "в origin/$DEPLOY_BRANCH есть коммиты, которых нет локально." "git pull --ff-only origin $DEPLOY_BRANCH, проверить и запустить снова."
  else
    stop "локальная $DEPLOY_BRANCH и origin/$DEPLOY_BRANCH разошлись." "Забрать origin/$DEPLOY_BRANCH, слить, проверить, запушить."
  fi
fi
echo "  ✓ $DEPLOY_BRANCH = origin/$DEPLOY_BRANCH (${LOCAL_HEAD:0:9})"

# ── 3. Сверка с сервером ───────────────────────────────────────────────────
# На сервер выкладывают и другие люди, иногда прямо мимо GitHub. Сервер в приоритете:
# пока его код не совпадает с коммитом из локальной истории, не выкладываем.
echo "→ Сверяю код на сервере ($HOST:$SERVER_ROOT)…"
SERVER_HEAD="$(ssh "$HOST" "$SERVER_GIT -C '$SERVER_ROOT' rev-parse HEAD" | tr -d '\r')" \
  || stop "не удалось прочитать коммит на сервере." "ssh $HOST \"$SERVER_GIT -C $SERVER_ROOT rev-parse HEAD\""
case "$SERVER_HEAD" in
  [0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) ;;
  *) stop "непонятный ответ git на сервере: '$SERVER_HEAD'." ;;
esac
if ! git -C "$ROOT" cat-file -e "$SERVER_HEAD^{commit}" 2>/dev/null; then
  stop "на сервере коммит ${SERVER_HEAD:0:9}, которого нет в локальной истории (коммитили прямо на сервере)." \
    "Забрать его: git fetch $HOST:$SERVER_ROOT … или скачать код и сделать коммит «Снимок сервера …», затем слить в $DEPLOY_BRANCH."
fi
if ! git -C "$ROOT" merge-base --is-ancestor "$SERVER_HEAD" "$LOCAL_HEAD"; then
  stop "коммит сервера ${SERVER_HEAD:0:9} не входит в историю $DEPLOY_BRANCH — выкладка затёрла бы чужую работу." \
    "Слейте ${SERVER_HEAD:0:9} в $DEPLOY_BRANCH (git merge ${SERVER_HEAD:0:9}), проверьте, запушьте."
fi

CHECK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/yug-server-check.XXXXXX")"
trap 'rm -rf "$CHECK_DIR"' EXIT
mkdir -p "$CHECK_DIR/commit"
# Сравниваем содержимое каждого файла, который git отслеживает в коммите сервера (node_modules, dist,
# .env и загрузки git не отслеживает — они не участвуют): sha256 на сервере против того же коммита
# локально. Гнать все ~55 МБ по сети на каждую выкладку незачем — скачиваются только расходящиеся файлы.
git -C "$ROOT" ls-tree -r -z --name-only "$SERVER_HEAD" | perl -0 -ne 'print unless m{(^|/)\.env($|\.)}' > "$CHECK_DIR/files0"
git -C "$ROOT" archive "$SERVER_HEAD" | tar -x -C "$CHECK_DIR/commit"
(cd "$CHECK_DIR/commit" && xargs -0 shasum -a 256 < "$CHECK_DIR/files0" 2>/dev/null | LC_ALL=C sort) > "$CHECK_DIR/commit.sum" || true
ssh "$HOST" "cd '$SERVER_ROOT' && xargs -0 sha256sum 2>/dev/null; true" < "$CHECK_DIR/files0" | tr -d '\r' | LC_ALL=C sort > "$CHECK_DIR/server.sum" \
  || stop "не удалось посчитать контрольные суммы на сервере." "ssh $HOST sha256sum … ($SERVER_ROOT)"
[ -s "$CHECK_DIR/server.sum" ] || stop "сервер не вернул ни одной контрольной суммы — сверка невозможна."
# Файл есть в коммите, а на сервере изменён или удалён (или наоборот) — строки не совпадут
CHANGED="$(diff "$CHECK_DIR/commit.sum" "$CHECK_DIR/server.sum" | sed -nE 's/^[<>] [0-9a-f]{64} [ *]//p' | LC_ALL=C sort -u || true)"
# Файлы, которые есть только на сервере (новые исходники, положенные мимо git). Сборки, зависимости,
# .env, загрузки и служебное состояние синхронизации фидов — не код, их не считаем.
# --no-optional-locks: git status не трогает индекс сервера (сверка только читает).
EXTRA="$(ssh "$HOST" "$SERVER_GIT --no-optional-locks -C '$SERVER_ROOT' status --porcelain --untracked-files=all" | tr -d '\r' \
  | grep -E '^\?\? ' | sed 's/^?? //' \
  | grep -vE '(^|/)(node_modules|dist|dist-ssr|dist\.[^/]*|dist-ssr\.[^/]*|storage|uploads|logs|qa-artifacts|coverage)/' \
  | grep -vE '(^|/)\.env(\.[^/]*)?$' \
  | grep -vE '^deploy/yugaktsent/profitbase-sync/state\.json(\.lock)?$' \
  | grep -vE '\.(log|tsbuildinfo)$' || true)"
if [ -n "$CHANGED" ] || [ -n "$EXTRA" ]; then
  # Серверные версии расходящихся файлов — рядом с репозиторием, для коммита «Снимок сервера…»
  SNAP="$(dirname "$ROOT")/server-snapshot-$TS"
  mkdir -p "$SNAP"
  printf '%s\n%s\n' "$CHANGED" "$EXTRA" | grep -v '^$' | tr '\n' '\0' \
    | ssh "$HOST" "cd '$SERVER_ROOT' && tar -czf - --null --ignore-failed-read -T - 2>/dev/null" | tar -xzf - -C "$SNAP" || true
  echo "" >&2
  if [ -n "$CHANGED" ]; then
    echo "Файлы на сервере отличаются от коммита ${SERVER_HEAD:0:9} (изменены или удалены):" >&2
    echo "$CHANGED" | head -40 | sed 's/^/  /' >&2
    echo "$CHANGED" | head -5 | while IFS= read -r f; do
      [ -f "$SNAP/$f" ] && diff -u "$CHECK_DIR/commit/$f" "$SNAP/$f" 2>/dev/null | head -30 | sed 's/^/    /' >&2 || true
    done
  fi
  if [ -n "$EXTRA" ]; then
    echo "Файлы есть только на сервере (вне git):" >&2
    echo "$EXTRA" | head -40 | sed 's/^/  /' >&2
  fi
  stop "код на сервере расходится с локальной историей — кто-то правил прямо на сервере." \
    "Серверные версии файлов скачаны в $SNAP." \
    "Забрать их отдельным коммитом «Снимок сервера $(date +%d.%m)», свои правки положить сверху," \
    "конфликты разобрать по смыслу, запушить в $DEPLOY_BRANCH и запустить выкладку снова."
fi
echo "  ✓ сервер на ${SERVER_HEAD:0:9}, файлы совпадают с коммитом, коммит входит в $DEPLOY_BRANCH"

# Домен сайта: явный VITE_PUBLIC_SITE_URL, иначе PUBLIC_SITE_URL из окружения API на сервере
# (/etc/yugaktsent/api.env) — один источник правды с API и пререндером после синхронизации фидов.
# Запасного адреса нет: сборка со старым доменом вернула бы canonical/og на адрес с 301.
if [ -z "${VITE_PUBLIC_SITE_URL:-}" ]; then
  VITE_PUBLIC_SITE_URL="$(ssh "$HOST" "grep -E '^PUBLIC_SITE_URL=' /etc/yugaktsent/api.env | tail -1 | cut -d= -f2-" | tr -d '\r"'"'"'' || true)"
fi
VITE_PUBLIC_SITE_URL="${VITE_PUBLIC_SITE_URL%/}"
case "$VITE_PUBLIC_SITE_URL" in
  https://*) ;;
  *) echo "Домен сайта не определён (VITE_PUBLIC_SITE_URL или PUBLIC_SITE_URL в /etc/yugaktsent/api.env): '$VITE_PUBLIC_SITE_URL'" >&2; exit 1 ;;
esac
export VITE_PUBLIC_SITE_URL
echo "→ Домен сборки: $VITE_PUBLIC_SITE_URL"
export VITE_DEFAULT_BRAND="${VITE_DEFAULT_BRAND:-Южный акцент}"
export VITE_DEFAULT_REGION_CODE="${VITE_DEFAULT_REGION_CODE:-anapa}"
export VITE_IMAGE_PROXY=1 VITE_IMAGE_PROXY_LOCAL=1 VITE_ADMIN_DEMO_EDITING=1
# Картинки со старого адреса (абсолютные ссылки в базе до миграции 2026-12-10-domain-move.sql) — тоже «свои»
export VITE_LEGACY_SITE_HOSTS="${VITE_LEGACY_SITE_HOSTS-yugaktsent.neeklo.ru}"
# Ресайз планировок ССК: =1 только после правки nginx (docs/ops/nginx-2026-12-06-ssk-resize.md)
export VITE_IMAGE_PROXY_SSK_RESIZE="${VITE_IMAGE_PROXY_SSK_RESIZE:-1}"

cd "$ROOT/packages/shared" && node_modules/.bin/tsc -p .
cd "$ROOT/apps/web"
node_modules/.bin/vite build
node_modules/.bin/vite build --config vite.ssr.config.ts
# Домен в index.html/robots.txt/sitemap.xml подставляет сборка (vite.config.ts). Страховка: в dist
# не должно остаться ни плейсхолдера, ни прежнего адреса, если сборка идёт под другой домен.
LEFT="$(grep -rlF -e "__LG_SITE_URL__" dist --include='*.html' --include='*.txt' --include='*.xml' || true)"
if [ "$VITE_PUBLIC_SITE_URL" != "https://yugaktsent.neeklo.ru" ]; then
  LEFT="$LEFT$(grep -rlF "https://yugaktsent.neeklo.ru" dist --include='*.html' --include='*.txt' --include='*.xml' || true)"
fi
if [ -n "$LEFT" ]; then
  echo "В dist остался чужой домен или плейсхолдер:" >&2; echo "$LEFT" >&2; exit 1
fi

# Какой коммит выложен — видно на сервере в dist/.deployed-commit (git сервера выкладка фронта не двигает)
echo "$LOCAL_HEAD $TS" > dist/.deployed-commit

ssh "$HOST" "rm -rf $REMOTE/dist.new $REMOTE/dist-ssr.new"
rsync -az --delete dist/ "$HOST:$REMOTE/dist.new/"
rsync -az --delete dist-ssr/ "$HOST:$REMOTE/dist-ssr.new/"

ssh "$HOST" bash -s <<EOF
set -euo pipefail
cd "$REMOTE"
cp -a dist "/root/rollback-web-dist-$TS"
cp -a dist-ssr "/root/rollback-web-dist-ssr-$TS"
# старые чанки — для вкладок, открытых до выкладки; шаблон пререндера НЕ переносим
cp -rn dist/assets/. dist.new/assets/ 2>/dev/null || true
mv dist "dist.old-$TS" && mv dist.new dist
mv dist-ssr "dist-ssr.old-$TS" && mv dist-ssr.new dist-ssr
cp dist/index.html dist/spa-template.html
chown -R root:root dist dist-ssr
# пререндер ограничен 300 с и может вернуть 124 уже после «Готово» — чистку это не должно останавливать
VITE_PUBLIC_SITE_URL="$VITE_PUBLIC_SITE_URL" PUBLIC_SITE_URL="$VITE_PUBLIC_SITE_URL" bash ../../deploy/yugaktsent/scripts/prerender-web.sh | tail -3 || echo "prerender exit \$?"
# оставляем 3 последние старые сборки
ls -dt dist.old-* 2>/dev/null | tail -n +4 | xargs -r rm -rf
ls -dt dist-ssr.old-* 2>/dev/null | tail -n +4 | xargs -r rm -rf
echo "web deployed $TS"
EOF
