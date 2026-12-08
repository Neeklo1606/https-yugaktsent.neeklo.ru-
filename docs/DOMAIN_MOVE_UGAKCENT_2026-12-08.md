# Переезд на www.ugakcent.ru — порядок на 08.12.2026

Дополняет `docs/DOMAIN_MOVE_RUNBOOK.md` (общий порядок). Здесь — факты по домену заказчика и решения.

## Что сейчас (проверено 07.12, только чтение)
- Домен `ugakcent.ru`, регистратор Reg.ru, оплачен до 18.11.2027.
- DNS делегирован на **Tilda** (`ns1.tildadns.com`, `ns2.tildadns.com`): `ugakcent.ru` и `www` → 176.57.64.189 (Tilda за DDoS-Guard).
- Старый сайт на Tilda: главный адрес **`https://www.ugakcent.ru`** (без www → 301 на www). Страниц три: `/`, `/aboutcompany`, `/policy`.
- Записей **MX нет**, TXT нет → почты на домене нет, ломать нечего.

## Решения
- Главный адрес нового сайта — **`https://www.ugakcent.ru`** (как у старого сайта: сохраняется индексация и ссылки).
  `ugakcent.ru` и `yugaktsent.neeklo.ru` → 301 на `https://www.ugakcent.ru$request_uri`.
- Старые адреса Tilda → 301: `/aboutcompany` → `/about`, `/policy` → `/privacy`.
- Сервер прежний: 31.192.111.33 (IPv6 нет → AAAA не нужны).

## DNS (делает Никита в Reg.ru утром, после OK; старый сайт на Tilda перестанет открываться)
Вариант 1 (рекомендую): в Reg.ru → домен → «DNS-серверы» → «Бесплатные DNS-серверы Reg.ru» (`ns1.reg.ru`, `ns2.reg.ru`),
затем «Управление зоной»:
| Тип | Имя | Значение | TTL |
|---|---|---|---|
| A | @ | 31.192.111.33 | 300 |
| A | www | 31.192.111.33 | 300 |
Смена NS расходится до 24 ч (обычно 1–3 ч). Вариант 2 — те же A-записи в DNS-панели Tilda (нужен вход в Tilda), расходится быстрее.

## Наши шаги после того, как `dig +short www.ugakcent.ru` = 31.192.111.33
1. Бэкап конфига nginx и `/etc/yugaktsent/api.env`.
2. `certbot certonly --webroot -w /var/www/certbot -d ugakcent.ru -d www.ugakcent.ru`.
3. nginx: **не ставить шаблон поверх живого конфига** — живой файл содержит строки панели HostCare
   (`include /etc/nginx/snippets/hostcare-verify.conf`, `proxy_set_header Accept-Encoding $hc_upstream_ae`, `charset …`),
   которых нет в шаблоне (сверено 08.12). Новый конфиг = копия живого `yugaktsent.neeklo.ru.conf` с заменой домена и пути сертификата
   + блоки 301 для `ugakcent.ru` и `yugaktsent.neeklo.ru` (как генерирует `install-nginx.sh` с `REDIRECT_DOMAINS`)
   + `location = /aboutcompany` и `/policy` из шаблона; старый файл убрать из `sites-enabled` (там тот же `listen 127.0.0.1:8099`).
4. **HostCare: у нового домена сразу выключить Метрику.**
5. `api.env`: `PUBLIC_SITE_URL=https://www.ugakcent.ru`, `CORS_ORIGINS=https://www.ugakcent.ru,https://ugakcent.ru` → рестарт API, пересборка sitemap.
6. Сайт: `VITE_PUBLIC_SITE_URL=https://www.ugakcent.ru bash deploy/yugaktsent/scripts/deploy-web-remote.sh`.
7. Проверка: прогон 375/768/1440, тестовая заявка, `curl -sI https://yugaktsent.neeklo.ru/catalog` → 301, sitemap/robots/canonical на новом домене.
8. Яндекс Вебмастер (аккаунт заказчика): добавить `https://www.ugakcent.ru`, подтвердить, sitemap. Ключ Яндекс Карт — под `ugakcent.ru` и `www`.

Правки nginx и выпуск сертификата на общем сервере — только с OK Никиты.

## TrendAgent (подключение фида)
- Формат: JSON, `https://dataout.trendagent.ru/krasnodar/about.json` (+ `blocks`, `buildings`, `apartments`, справочники), обновление раз в неделю (пн).
- Доступ — по белому списку IP, выдаёт личный менеджер заказчика в TrendAgent; доступы выдаются по пятницам после 15:00 МСК
  (данные нужно передать до 15:00 пятницы). Запрос менеджеру:
  - регион: КРД (Краснодар/край);
  - название АН: АН «Южный Акцент» (ИП Гончаров В. А.);
  - тип недвижимости: новостройки;
  - выдать доступ;
  - IP: 31.192.111.33 (сервер сайта) + IP компьютера разработчика.
- Импортёр TrendAgent уже есть в коде (`apps/api/src/modules/feed-import`, перенесён из LiveGrid), сейчас выключен флагами
  (`FEED_IMPORT_PROCESSOR_ENABLED=false`, `FEED_HTTP_FETCH_ALLOWED=false`). После выдачи доступа: проверить `about.json` с сервера,
  включить регион `krasnodar`, отфильтровать ЖК по нужным городам (Анапа, Новороссийск, Краснодар, Майкоп) и **не задвоить** ЖК,
  которые уже идут из фидов застройщиков (ССК, Profitbase, ЦИАН): совпадающие ЖК брать из одного источника.
- FAQ TrendAgent перечитан целиком 08.12 (в браузере). В фид попадают и ЖК, реклама которых запрещена, — нужен фильтр. Связь квартир с ЖК — по `block_id`; координаты ЖК в `blocks.json`, корпусов — в `buildings.json`.
- В фиде ТА нет: ипотечных программ, фото отделки, поэтажных планов, хода строительства, признака «апартаменты».
