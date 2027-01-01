#!/usr/bin/env bash
# Ставит конфиг nginx для сайта из шаблона deploy/yugaktsent/nginx/.
# Идемпотентен, вызывается из deploy-full.sh и provision-server.sh.
#
# Если сертификата Let's Encrypt для домена ещё нет (первый запуск на новом
# сервере), ставит временный конфиг только на :80 с /.well-known и выпускает
# сертификат через certbot --webroot, затем ставит полный конфиг.
#
# Usage: SITE_DOMAIN=www.ugakcent.ru [CERTBOT_EMAIL=...] bash deploy/yugaktsent/scripts/install-nginx.sh
#
# Переезд домена: REDIRECT_DOMAINS="ugakcent.ru yugaktsent.neeklo.ru" — эти домены отдают 301 на
# https://SITE_DOMAIN$request_uri. Сертификат берётся из /etc/letsencrypt/live/<домен>, если он есть,
# иначе — общий сертификат SITE_DOMAIN (выпустите его с -d SITE_DOMAIN -d <домен>). Старый конфиг
# /etc/nginx/sites-enabled/<домен>.conf отключается: в нём тот же внутренний server 127.0.0.1:8099.
set -euo pipefail

DEPLOY_ROOT="${DEPLOY_ROOT:-/var/www/yugaktsent-lg}"
SITE_DOMAIN="${SITE_DOMAIN:?Задайте SITE_DOMAIN (основной домен сайта, например www.ugakcent.ru)}"
SRC="$DEPLOY_ROOT/deploy/yugaktsent/nginx"
SITE_CONF="/etc/nginx/sites-available/${SITE_DOMAIN}.conf"
SITE_LINK="/etc/nginx/sites-enabled/${SITE_DOMAIN}.conf"
CERT="/etc/letsencrypt/live/${SITE_DOMAIN}/fullchain.pem"

mkdir -p /var/cache/nginx/yug_img /var/www/certbot
chown www-data:www-data /var/cache/nginx/yug_img 2>/dev/null || true
install -m 0644 "$SRC/yugaktsent-http.conf" /etc/nginx/conf.d/yugaktsent-http.conf

# Дефолтный сайт nginx перехватывает :80 — убираем
rm -f /etc/nginx/sites-enabled/default

if [ ! -f "$CERT" ]; then
  echo "=== Сертификата для $SITE_DOMAIN нет — временный конфиг :80 и certbot ==="
  cat > "$SITE_CONF" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name ${SITE_DOMAIN} ${REDIRECT_DOMAINS:-};
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 503; }
}
EOF
  ln -sf "$SITE_CONF" "$SITE_LINK"
  nginx -t && systemctl reload nginx
  if [ -z "${CERTBOT_EMAIL:-}" ]; then
    echo "ERROR: задайте CERTBOT_EMAIL для выпуска сертификата (DNS A-запись должна уже указывать на этот сервер)"
    exit 1
  fi
  # Домены из REDIRECT_DOMAINS без своего сертификата входят в общий (A-записи уже на этом сервере)
  extra_d=()
  for d in ${REDIRECT_DOMAINS:-}; do
    [ -f "/etc/letsencrypt/live/$d/fullchain.pem" ] || extra_d+=(-d "$d")
  done
  certbot certonly --webroot -w /var/www/certbot -d "$SITE_DOMAIN" "${extra_d[@]}" \
    --email "$CERTBOT_EMAIL" --agree-tos --non-interactive
fi

# Живой конфиг правили на сервере руками (301 со старых адресов и Tilda, HostCare). Молча не перезаписываем:
# приоритет у сервера. Заменить шаблоном осознанно — NGINX_OVERWRITE=1 (копия прежнего останется в /root).
if [ -f "$SITE_CONF" ] && grep -q 'proxy_pass' "$SITE_CONF"; then
  if [ "${NGINX_OVERWRITE:-0}" != "1" ]; then
    echo "nginx: $SITE_CONF уже есть — оставляю как есть (NGINX_OVERWRITE=1, чтобы заменить шаблоном)"
    ln -sf "$SITE_CONF" "$SITE_LINK"
    nginx -t && systemctl reload nginx
    exit 0
  fi
  cp "$SITE_CONF" "/root/nginx-${SITE_DOMAIN}.conf.bak-$(date +%Y%m%d-%H%M%S)"
fi

sed "s/__DOMAIN__/${SITE_DOMAIN}/g" "$SRC/site.conf.template" > "$SITE_CONF"
for d in ${REDIRECT_DOMAINS:-}; do
  [ "$d" = "$SITE_DOMAIN" ] && continue
  cert_dir="/etc/letsencrypt/live/$d"
  [ -f "$cert_dir/fullchain.pem" ] || cert_dir="/etc/letsencrypt/live/${SITE_DOMAIN}"
  if [ -e "/etc/nginx/sites-enabled/$d.conf" ] || [ -L "/etc/nginx/sites-enabled/$d.conf" ]; then
    mv "/etc/nginx/sites-enabled/$d.conf" "/root/nginx-$d.conf.disabled-$(date +%Y%m%d-%H%M%S)"
  fi
  cat >> "$SITE_CONF" <<REDIR

# 301 со старого/второго адреса $d → https://${SITE_DOMAIN} (install-nginx.sh, REDIRECT_DOMAINS)
server {
    listen 80;
    listen [::]:80;
    server_name $d;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 301 https://${SITE_DOMAIN}\$request_uri; }
}
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name $d;
    ssl_certificate     $cert_dir/fullchain.pem;
    ssl_certificate_key $cert_dir/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    location / { return 301 https://${SITE_DOMAIN}\$request_uri; }
}
REDIR
done
ln -sf "$SITE_CONF" "$SITE_LINK"
nginx -t && systemctl reload nginx
echo "nginx: $SITE_CONF установлен"
