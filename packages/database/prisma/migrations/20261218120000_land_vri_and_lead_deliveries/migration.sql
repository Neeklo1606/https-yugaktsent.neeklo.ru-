-- Добавочная миграция (без потери данных):
-- 1) участки: вид разрешённого использования и список коммуникаций — для мастера объектов и выгрузок в площадки;
-- 2) журнал отправок заявок в CRM/каналы — для страницы «CRM и уведомления» и повтора неудачных.
ALTER TABLE "listing_land" ADD COLUMN "permitted_use" TEXT;
ALTER TABLE "listing_land" ADD COLUMN "communications" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "lead_deliveries" (
    "id" SERIAL NOT NULL,
    "request_id" INTEGER,
    "channel" VARCHAR(32) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "error" VARCHAR(300),
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "is_test" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "lead_deliveries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "lead_deliveries_created_at_idx" ON "lead_deliveries"("created_at");
CREATE INDEX "lead_deliveries_status_created_at_idx" ON "lead_deliveries"("status", "created_at");
CREATE INDEX "lead_deliveries_request_id_idx" ON "lead_deliveries"("request_id");
ALTER TABLE "lead_deliveries" ADD CONSTRAINT "lead_deliveries_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
