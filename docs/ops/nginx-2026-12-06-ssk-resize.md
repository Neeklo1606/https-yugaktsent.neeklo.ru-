# Правка nginx 06.12.2026 — ресайз планировок ССК (С1 акта 02.12) — ПРИМЕНЕНА 08.12.2026 (бэкап /root/nginx-yugaktsent.conf.bak-20261207-232408)

Зачем: планировки ССК на главной («Квартиры в продаже») и в каталоге идут через `/img/ssk/…` в полном размере
(PNG до 186 КБ каждая, главная — 2,9 МБ). С ресайзом карточка берёт копию 480 px.

Применять только с OK владельца сервера. Файл: `/etc/nginx/sites-enabled/yugaktsent.neeklo.ru.conf`.
`/etc/nginx/hostcare/*` не трогать. Перед правкой: `cp -a <файл> /root/nginx-yugaktsent.conf.bak-$(date +%Y%m%d-%H%M%S)`,
после: `nginx -t && systemctl reload nginx`; при ошибке — вернуть копию.

## 1. Внутренний server `127.0.0.1:8099` (рядом с `location ~ "^/s/(upload/…`)

```nginx
location ~ "^/rs/(480|800|1280)/(upload/.+\.(?:png|jpe?g|webp))$" {
    set $w $1;
    proxy_pass https://bx.sskuban.ru/$2;
    proxy_set_header Host bx.sskuban.ru;
    proxy_ssl_server_name on;
    proxy_ssl_name bx.sskuban.ru;
    image_filter resize $w -;
    image_filter_jpeg_quality 78;
    image_filter_interlace on;
    image_filter_buffer 12M;
}
```

## 2. Публичный server (рядом с `location ~ "^/img/ssk/(upload/.+)$"`)

```nginx
location ~ "^/img/(480|800|1280)/ssk/(upload/.+)$" {
    proxy_pass http://127.0.0.1:8099/rs/$1/$2;
    proxy_cache yug_img;
    proxy_cache_key $uri;
    proxy_cache_valid 200 30d;
    proxy_cache_valid any 1m;
    proxy_cache_lock on;
    proxy_cache_use_stale error timeout updating;
    proxy_ignore_headers Cache-Control Expires Set-Cookie;
    add_header Cache-Control "public, max-age=2592000, immutable";
    add_header X-Img-Cache $upstream_cache_status;
    add_header Strict-Transport-Security $sec_hsts always;
    add_header X-Content-Type-Options "nosniff" always;
    access_log off;
}
```

То же уже внесено в `deploy/yugaktsent/nginx/site.conf.template` (туда же дописан и применённый 23.11 `/img/ssk/`).

## 3. Проверка и включение во фронте
1. `curl -sI https://yugaktsent.neeklo.ru/img/480/ssk/upload/<путь планировки> | grep -i -E "^HTTP|content-length|x-img-cache"` —
   200, размер заметно меньше оригинала.
2. Собрать и выложить сайт с `VITE_IMAGE_PROXY_SSK_RESIZE=1` (флаг читают `deploy-full.sh`, `deploy-web-remote.sh`,
   `prerender-web.sh`; по умолчанию 0, чтобы сайт не ссылался на адреса, которых ещё нет в nginx).
3. Перезамер веса главной (было 2,9 МБ).
