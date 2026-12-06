# CSP в рабочий режим (С4) — разбор отчётов 06.12.2026, НЕ ПРИМЕНЕНО

## Что показали отчёты (`grep "CSP report-only" /var/log/yugaktsent-lg/api-out.log*`, 23.11–02.12)
Приёмник пишет каждое новое нарушение один раз, поэтому числа — это разные адреса, а не число показов.

| Нарушение | Сколько | Что сломается при включении политики как есть |
|---|---|---|
| `script-src-elem https://core-renderer-tiles.maps.yandex.net` | 35 | **Яндекс Карты** (тайлы карты грузятся как скрипт) — карта в ЖК, «Поиск на карте», «Контакты» |
| `script-src-elem https://ymizirm0k1.ru` (случайный домен) | 9 | Синхронизация Метрики против блокировщиков. Не нужна, блокировать можно |
| `connect-src https://mc.yandex.md`, `frame-src https://mc.yandex.md` | 3 + 1 | Зеркало Метрики (отправка данных и Вебвизор) у части посетителей |
| `img-src https://qa.invalid` | 1 | Тестовый адрес из прогона QA, не важно |

**Вывод: включать текущую политику в рабочий режим нельзя — перестанут работать карты.**

## Шаг 1. Исправленная политика, снова в режиме отчёта (неделя)
В трёх HTML-локациях `/etc/nginx/sites-enabled/yugaktsent.neeklo.ru.conf` заменить значение заголовка на:

```
default-src 'self'; script-src 'self' 'unsafe-inline' https://mc.yandex.ru https://yastatic.net https://api-maps.yandex.ru https://*.yandex.ru https://*.yandex.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https://mc.yandex.ru https://*.yandex.ru wss://mc.yandex.ru https://api-maps.yandex.ru https://*.yandex.net https://mc.yandex.md https://mc.yandex.com https://mc.yandex.by https://mc.yandex.kz; frame-src 'self' https://yandex.ru https://*.yandex.ru https://mc.yandex.md https://mc.yandex.com https://www.youtube.com https://www.youtube-nocookie.com https://rutube.ru https://vk.com https://vkvideo.ru; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; report-uri /api/v1/csp-report
```

Перед правкой: `cp -a <файл> /root/nginx-yugaktsent.conf.bak-$(date +%Y%m%d-%H%M%S)`; после: `nginx -t && systemctl reload nginx`.
Проверить: карта ЖК, «Поиск на карте», «Контакты», Метрика после «Принять», видео ЖК.

## Шаг 2. Через неделю без новых нужных нарушений
Заменить `Content-Security-Policy-Report-Only` на `Content-Security-Policy` (политику не менять), `nginx -t`, reload,
повторить проверку карт, Метрики и видео в чистом браузере. Откат — вернуть копию конфига.
