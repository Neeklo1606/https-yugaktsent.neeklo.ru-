#!/usr/bin/env node
/**
 * TrendAgent в «Фидах и источниках»: по строке на каждый ЖК из городов агентства, все ВЫКЛЮЧЕНЫ.
 * Включать по одному в админке: в выгрузке есть ЖК, реклама которых запрещена, список даёт менеджер TrendAgent.
 * ЖК, которые уже идут из фидов застройщиков, пропускаются (OWN) — иначе на сайте были бы дубли.
 * Повторный запуск добавляет только новые ЖК; существующие строки не трогает.
 *
 *   node --env-file=/etc/yugaktsent/profitbase-sync.env deploy/yugaktsent/scripts/add-trendagent-feeds.mjs [--apply]
 */
const APPLY = process.argv.includes("--apply");
const ROOT = "https://dataout.trendagent.ru/krasnodar";
const CITY = { Анапа: "anapa", Новороссийск: "novorossiysk", Краснодар: "krasnodar", Майкоп: "maykop" };
/** Названия в TrendAgent, под которыми там записаны ЖК с фидами застройщиков */
const OWN = new Set([
  "На высоком берегу", "Гостиничный комплекс Мореград", "Хозяин Морей", "ГК Сан Гарден Хотел&СПА", "Усадьба Гостагаевская",
  "IT гостиничный комплекс Корсаков", "Гостиничный комплекс Николай 1", "Эден Ривьера", "18/3", "Граф Толстой",
  "Резиденция морей", "Барса", "ЮЖНО", "Первое место", "Родные Просторы", "Патрики", "Сердце", "Фонтаны", "Горные высоты", "Долина",
]);

const base = (process.env.LG_API_BASE || "http://127.0.0.1:3025/api/v1").replace(/\/$/, "");
const { LG_ADMIN_EMAIL: email, LG_ADMIN_PASSWORD: password } = process.env;
if (!email || !password) throw new Error("Нужны LG_ADMIN_EMAIL и LG_ADMIN_PASSWORD");

let token;
async function call(path, method = "GET", body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
const ta = async (name) => {
  const res = await fetch(`${ROOT}/${name}.json`);
  if (!res.ok) throw new Error(`TrendAgent ${name}.json: HTTP ${res.status}`);
  return res.json();
};

token = (await call("/auth/login", "POST", { email, password })).accessToken;
const [blocks, districts, regionsRaw, links] = await Promise.all([ta("blocks"), ta("regions"), call("/admin/regions"), call("/admin/feed-links")]);
const siteBlocks = [];
for (const code of Object.values(CITY)) {
  const id = (Array.isArray(regionsRaw) ? regionsRaw : regionsRaw.data).find((r) => r.code === code)?.id;
  if (id) siteBlocks.push(...(await call(`/admin/blocks?region_id=${id}&per_page=200`)).data.map((b) => ({ ...b, regionId: id })));
}
const regions = Array.isArray(regionsRaw) ? regionsRaw : regionsRaw.data;
const cityOf = new Map(districts.map((d) => [d._id, d.name]));
// Какие ЖК сейчас с квартирами — по кэшу синхронизации, если он есть; иначе берём все
const { readdir } = await import("node:fs/promises");
const cache = await readdir(`${process.env.TRENDAGENT_CACHE_DIR || "/var/tmp/yugaktsent-trendagent"}/krasnodar`).catch(() => null);
const withFlats = cache && new Set(cache.filter((f) => f.endsWith(".ndjson")).map((f) => f.slice(0, -7)));
if (!withFlats) throw new Error("Нет кэша выпуска: сначала должна пройти синхронизация с TrendAgent");

const existing = new Set(links.map((l) => l.feedUrl));
// Два источника на один ЖК снимали бы квартиры друг друга — имя в пределах города занято один раз
const nameKey = (regionId, name) => `${regionId}|${String(name).toLowerCase().replace(/ё/g, "е").replace(/^жк\s+/, "").trim()}`;
const taken = new Set([...links.map((l) => nameKey(l.regionId, l.blockName || l.name)), ...siteBlocks.map((b) => nameKey(b.regionId, b.name))]);
let added = 0;
for (const b of blocks) {
  const city = cityOf.get(b.district);
  const region = regions.find((r) => r.code === CITY[city]);
  if (!region || OWN.has(b.name) || !withFlats.has(b._id)) continue;
  const feedUrl = `${ROOT}/apartments.json#block=${b._id}`;
  if (existing.has(feedUrl)) continue;
  if (taken.has(nameKey(region.id, b.name))) {
    console.warn(`пропущен, ЖК с таким названием уже есть: ${city}, ${b.name}`);
    continue;
  }
  taken.add(nameKey(region.id, b.name));
  added += 1;
  if (APPLY) {
    await call("/admin/feed-links", "POST", {
      regionId: region.id, name: `TrendAgent · ${city} · ${b.name}`, blockName: b.name, feedUrl, provider: "trendagent", isEnabled: false, sortOrder: 500, mediaMode: "remote",
    });
  } else console.log(`${city}: ${b.name}`);
}
console.log(`${APPLY ? "Добавлено" : "Будет добавлено"} ЖК: ${added} (выключены)`);
