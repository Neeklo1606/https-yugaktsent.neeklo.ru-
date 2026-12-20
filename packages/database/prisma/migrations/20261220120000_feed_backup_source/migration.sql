-- Добавочная миграция (без потери данных): резервный источник фида, откуда взяты данные
-- в последнем прогоне и когда фид последний раз обновился успешно.
ALTER TABLE "feed_links" ADD COLUMN "backup_feed_url" TEXT;
ALTER TABLE "feed_links" ADD COLUMN "last_sync_source" VARCHAR(16);
ALTER TABLE "feed_links" ADD COLUMN "last_good_at" TIMESTAMP(3);
UPDATE "feed_links" SET "last_good_at" = "last_synced_at" WHERE "last_sync_status" = 'ok';
