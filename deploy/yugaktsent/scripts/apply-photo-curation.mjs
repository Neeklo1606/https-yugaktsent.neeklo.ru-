#!/usr/bin/env node
/**
 * Разметка фото ЖК (08.12, отзыв заказчика «где-то интерьер, где-то экстерьер»):
 *  — каждому фото обложки и галереи ставит вид: экстерьер / интерьер / ход строительства / планировка;
 *  — ЖК, где из фида пришли одни интерьеры, получает фасады из того же фида ССК и обложку-фасад;
 *  — у Eden и Sun Garden убирает повторы (один кадр под разными адресами).
 *
 * Запуск на сервере из каталога profitbase-sync (нужны его зависимости и учётка админки):
 *   cd deploy/yugaktsent/profitbase-sync && DOTENV_CONFIG_PATH=/etc/yugaktsent/profitbase-sync.env \
 *     node -r dotenv/config ../scripts/apply-photo-curation.mjs ../data/photo-curation-2026-12-08.json [--dry]
 *
 * Перед изменением сверяет текущие обложку и галерею со снимком в JSON: если менеджер уже что-то
 * поменял в админке, ЖК пропускается (метки по номерам фото иначе встали бы не на те кадры).
 */
import { readFileSync } from "node:fs";
import { LiveGridClient } from "../profitbase-sync/src/livegridClient.js";
import { absoluteMediaUrl } from "../profitbase-sync/src/syncFeed.js";

const [planPath, flag] = process.argv.slice(2);
if (!planPath) {
  console.error("usage: apply-photo-curation.mjs <plan.json> [--dry]");
  process.exit(2);
}
const dry = flag === "--dry";
const plan = JSON.parse(readFileSync(planPath, "utf8"));

const lg = new LiveGridClient(process.env.LG_API_BASE, process.env.LG_ADMIN_EMAIL, process.env.LG_ADMIN_PASSWORD);
await lg.login();

for (const [id, item] of Object.entries(plan)) {
  const blockId = Number(id);
  const block = await lg.api(`/admin/blocks/${blockId}`);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content) ? block.content : {};
  const cover = (block?.images ?? []).find((i) => i.kind === "RENDER")?.url ?? null;
  const gallery = Array.isArray(content.gallery) ? content.gallery : [];
  const current = [cover, ...gallery].filter(Boolean);
  if (JSON.stringify(current) !== JSON.stringify(item.snapshot)) {
    console.log(`[${blockId}] ${block.name}: фото уже менялись после снимка — пропуск`);
    continue;
  }

  const kinds = {};
  current.forEach((u, i) => {
    if (item.kinds[i]) kinds[u] = item.kinds[i];
  });

  let newCover = cover;
  let newGallery = gallery;
  if (item.newCover) {
    if (dry) {
      console.log(`[${blockId}] ${block.name}: скачал бы обложку и ${item.newExteriors.length} фасадов`);
      continue;
    }
    newCover = absoluteMediaUrl(await lg.uploadRemoteImage(item.newCover));
    const extra = [];
    for (const src of item.newExteriors ?? []) {
      try {
        extra.push(absoluteMediaUrl(await lg.uploadRemoteImage(src)));
      } catch (err) {
        console.warn(`[${blockId}] фото не скачано (${src}): ${err.message}`);
      }
    }
    for (const u of [newCover, ...extra]) kinds[u] = "exterior";
    // Прежняя обложка (интерьер) уходит в галерею после фасадов
    newGallery = [...extra, ...(cover ? [cover] : []), ...gallery].slice(0, 30);
  } else if (item.dropDuplicates) {
    newGallery = [];
    for (const u of gallery) delete kinds[u];
  }

  const summary = `${block.name}: обложка ${newCover === cover ? "прежняя" : "фасад"}, фото в галерее ${gallery.length} → ${newGallery.length}, меток ${Object.keys(kinds).length}`;
  if (dry) {
    console.log(`[${blockId}] (проверка) ${summary}`);
    continue;
  }
  if (newCover && newCover !== cover) await lg.api(`/admin/blocks/${blockId}/cover`, { method: "PUT", body: { url: newCover } });
  await lg.api(`/admin/blocks/${blockId}`, {
    method: "PUT",
    body: { content: { ...content, gallery: newGallery, galleryKinds: kinds } },
  });
  console.log(`[${blockId}] ${summary}`);
}
