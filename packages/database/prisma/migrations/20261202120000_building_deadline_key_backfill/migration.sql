-- Фильтр каталога по сроку сдачи ищет по deadline_key, а синхронизация фидов заполняла только deadline.
-- Только данные: копируем срок в ключ там, где ключа нет.
UPDATE "buildings" SET "deadline_key" = "deadline" WHERE "deadline_key" IS NULL AND "deadline" IS NOT NULL;
