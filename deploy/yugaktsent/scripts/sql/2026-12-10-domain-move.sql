-- Переезд сайта 2026-12-10: https://yugaktsent.neeklo.ru → https://www.ugakcent.ru
--
-- Разовая замена абсолютных ссылок на старый домен в данных: обложки и фото ЖК (block_images.url),
-- наполнение ЖК (blocks.content: gallery, masterplanUrl…), картинки и тексты новостей (news.image_url,
-- тексты), медиатека (media_files.url), фото и планировки лотов (listing_*: plan_url, photo_url,
-- extra_photo_urls), регионы (feed_regions.public_site_url), настройки сайта (site_settings.value:
-- og_image и т. п.), блоки контента, меню, профили — то есть ВСЕ текстовые/JSON-колонки схемы public,
-- кроме журналов и истории (заявки, CRM, логи, сессии, снимки, аудит — там это история, её не правим).
--
-- Почему абсолютный новый адрес, а не относительный /uploads/…: API обложек (DTO, IsUrl) принимает
-- только полный адрес, а синхронизация фидов (profitbase-sync) пишет и сравнивает полные адреса
-- от PUBLIC_SITE_URL — с относительными она сочла бы галереи «правкой из админки» и перестала их вести.
--
-- Запуск (на сервере, ПОСЛЕ бэкапа базы):
--   пробный прогон — только отчёт, всё откатывается:
--     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f 2026-12-10-domain-move.sql
--   применить:
--     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v apply=1 -f 2026-12-10-domain-move.sql
-- Количество строк по каждой колонке выводится в NOTICE. Повторный запуск безопасен (замен уже не будет).

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE _domain_move_report (tbl text, col text, rows_changed bigint) ON COMMIT DROP;

DO $$
DECLARE
  old_https constant text := 'https://yugaktsent.neeklo.ru';
  old_http  constant text := 'http://yugaktsent.neeklo.ru';
  new_url   constant text := 'https://www.ugakcent.ru';
  -- Журналы и история: не переписываем
  skip_tables constant text[] := ARRAY[
    '_prisma_migrations', 'sessions', 'telegram_auth_codes', 'audit_events',
    'requests', 'request_events',
    'crm_notifications', 'crm_threads', 'crm_thread_participants', 'crm_messages',
    'crm_automation_rules', 'crm_automation_actions', 'crm_followup_tasks', 'crm_analytics_snapshots',
    'listing_edit_history', 'listing_wizard_snapshots',
    'listing_geo_review_decisions', 'listing_geo_materialization_snapshots',
    'usage_events', 'invoices', 'import_batches',
    'news_rewrite_logs', 'news_publish_logs', 'user_browse_history'
  ];
  r record;
  expr text;
  n bigint;
  total bigint := 0;
BEGIN
  FOR r IN
    SELECT c.table_name, c.column_name, c.data_type, c.udt_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public'
      AND c.table_name <> ALL (skip_tables)
      AND (c.data_type IN ('text', 'character varying', 'json', 'jsonb')
           OR (c.data_type = 'ARRAY' AND c.udt_name IN ('_text', '_varchar')))
    ORDER BY c.table_name, c.column_name
  LOOP
    -- Приводим к тексту, меняем домен, возвращаем исходный тип
    expr := format('replace(replace(%I::text, %L, %L), %L, %L)', r.column_name, old_https, new_url, old_http, new_url);
    IF r.data_type IN ('json', 'jsonb', 'ARRAY') THEN
      expr := format('(%s)::%s', expr, CASE WHEN r.data_type = 'ARRAY' THEN r.udt_name::regtype::text ELSE r.data_type END);
    END IF;
    EXECUTE format(
      'UPDATE public.%I SET %I = %s WHERE %I::text LIKE %L',
      r.table_name, r.column_name, expr, r.column_name, '%://yugaktsent.neeklo.ru%'
    );
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN
      INSERT INTO _domain_move_report VALUES (r.table_name, r.column_name, n);
      RAISE NOTICE 'domain-move: %.% — % строк', r.table_name, r.column_name, n;
      total := total + n;
    END IF;
  END LOOP;
  RAISE NOTICE 'domain-move: всего изменено % строк (по колонкам)', total;
END $$;

-- Отчёт: что заменили
SELECT tbl AS "таблица", col AS "колонка", rows_changed AS "строк" FROM _domain_move_report ORDER BY tbl, col;

-- Контроль: где старый домен ещё упоминается (в т. ч. без https:// — в текстах; и в пропущенных журналах)
DO $$
DECLARE r record; n bigint;
BEGIN
  FOR r IN
    SELECT c.table_name, c.column_name FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public'
      AND (c.data_type IN ('text', 'character varying', 'json', 'jsonb') OR c.data_type = 'ARRAY')
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %I::text LIKE %L', r.table_name, r.column_name, '%yugaktsent.neeklo.ru%') INTO n;
    IF n > 0 THEN RAISE NOTICE 'domain-move: осталось упоминаний %.% — %', r.table_name, r.column_name, n; END IF;
  END LOOP;
END $$;

-- Регионы — проверка вручную: должен быть https://www.ugakcent.ru
SELECT id, code, name, public_site_url FROM feed_regions ORDER BY id;

\if :{?apply}
COMMIT;
\echo 'domain-move: ПРИМЕНЕНО (COMMIT)'
\else
ROLLBACK;
\echo 'domain-move: пробный прогон, всё откачено. Применить: -v apply=1'
\endif
