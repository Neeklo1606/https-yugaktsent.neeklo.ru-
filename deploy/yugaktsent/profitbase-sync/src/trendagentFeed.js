/**
 * TrendAgent (dataout.trendagent.ru): JSON-выгрузка края, обновляется раз в неделю.
 *
 * В админке каждый ЖК — отдельная строка «Фидов» с адресом
 *   https://dataout.trendagent.ru/krasnodar/apartments.json#block=<id ЖК>
 * так ЖК включается и выключается одним переключателем, как обычный фид.
 *
 * apartments.json весит ~170 МБ (все ЖК края), а у службы 512 МБ памяти, поэтому файл не читаем целиком:
 * скачиваем потоком один раз на выпуск и раскладываем квартиры по ЖК в кэш. Повторно не качаем,
 * пока в about.json не сменится дата выпуска.
 */
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { safeFetch } from "./safeFetch.js";

const HOST = "dataout.trendagent.ru";
const DICTS = ["blocks", "buildings", "regions", "rooms", "finishings"];
const DOWNLOAD_TIMEOUT_MS = 15 * 60 * 1000;
/** Сколько держим ответ about.json: за один прогон его спросят десятки ЖК */
const SNAPSHOT_TTL_MS = 10 * 60 * 1000;

export function parseTrendAgentUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.hostname !== HOST) return null;
  const region = u.pathname.split("/")[1];
  const blockId = new URLSearchParams(u.hash.slice(1)).get("block");
  return {
    region: /^[a-z0-9_-]+$/i.test(region) ? region : null,
    // id уходит в имя файла кэша — только шестнадцатеричный
    blockId: /^[a-f0-9]{24}$/i.test(blockId ?? "") ? blockId.toLowerCase() : null,
  };
}

export const isTrendAgentUrl = (raw) => parseTrendAgentUrl(raw) !== null;

/** Объекты верхнего уровня JSON-массива по мере чтения потока. Обрыв файла — ошибка, а не тихая потеря квартир. */
export async function* streamJsonArray(chunks) {
  const decoder = new StringDecoder("utf8");
  let depth = 0;
  let inString = false;
  let escaped = false;
  let current = "";
  let closed = false;
  for await (const chunk of chunks) {
    const text = decoder.write(chunk);
    let start = depth > 0 ? 0 : -1;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (c === 92) escaped = true;
        else if (c === 34) inString = false;
      } else if (c === 34) inString = true;
      else if (c === 123) {
        if (depth === 0) start = i;
        depth += 1;
      } else if (c === 125) {
        depth -= 1;
        if (depth === 0) {
          yield JSON.parse(current + text.slice(start, i + 1));
          current = "";
          start = -1;
        }
      } else if (c === 93 && depth === 0) closed = true;
    }
    if (start >= 0) current += text.slice(start);
  }
  if (!closed || depth !== 0) throw new Error("выгрузка TrendAgent оборвана");
}

async function get(region, name) {
  const res = await safeFetch(`https://${HOST}/${region}/${name}.json`, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (res.status === 403) throw new Error("TrendAgent закрыл доступ с нашего сервера (HTTP 403)");
  if (!res.ok) throw new Error(`TrendAgent: ${name}.json — HTTP ${res.status}`);
  return res;
}

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

/** Разложить квартиры по файлам ЖК: пишем порциями, в памяти держим не больше ~8 МБ */
export async function splitByBlock(chunks, dir) {
  const buffers = new Map();
  let size = 0;
  let total = 0;
  const seen = new Set();
  const flush = async () => {
    for (const [id, lines] of buffers) {
      await writeFile(join(dir, `${id}.ndjson`), lines.join(""), { flag: "a" });
    }
    buffers.clear();
    size = 0;
  };
  for await (const a of streamJsonArray(chunks)) {
    const id = String(a.block_id ?? "").toLowerCase();
    if (!/^[a-f0-9]{24}$/.test(id)) continue;
    const line = `${JSON.stringify(a)}\n`;
    if (!buffers.has(id)) buffers.set(id, []);
    buffers.get(id).push(line);
    seen.add(id);
    total += 1;
    size += line.length;
    if (size > 8_000_000) await flush();
  }
  await flush();
  return { total, blocks: seen.size };
}

async function buildSnapshot(region) {
  const root = process.env.TRENDAGENT_CACHE_DIR || "/var/tmp/yugaktsent-trendagent";
  const dir = join(root, region);
  const about = await (await get(region, "about")).json();
  const exportedAt = about.find((x) => x.name === "apartments")?.exported_at;
  if (!exportedAt) throw new Error("TrendAgent: в about.json нет даты выпуска");
  const ready = await readJson(join(dir, "ready.json")).catch(() => null);
  if (ready?.exportedAt !== exportedAt) {
    const next = `${dir}.new-${process.pid}`;
    await rm(next, { recursive: true, force: true });
    await mkdir(next, { recursive: true });
    try {
      for (const name of DICTS) await writeFile(join(next, `${name}.json`), JSON.stringify(await (await get(region, name)).json()));
      const stats = await splitByBlock((await get(region, "apartments")).body, next);
      if (!stats.total) throw new Error("TrendAgent: в выгрузке нет квартир");
      await writeFile(join(next, "ready.json"), JSON.stringify({ exportedAt, ...stats }));
      await rm(dir, { recursive: true, force: true });
      await rename(next, dir);
      console.log(`[trendagent] выпуск ${exportedAt}: ${stats.total} квартир, ${stats.blocks} ЖК`);
    } finally {
      await rm(next, { recursive: true, force: true });
    }
  }
  const [blocks, buildings, regions, rooms, finishings] = await Promise.all(DICTS.map((n) => readJson(join(dir, `${n}.json`))));
  const byId = (rows) => new Map(rows.map((r) => [r._id, r]));
  return { dir, exportedAt, blocks: byId(blocks), buildings: byId(buildings), regions: byId(regions), rooms: byId(rooms), finishings: byId(finishings) };
}

const snapshots = new Map();
export function loadSnapshot(region) {
  const cached = snapshots.get(region);
  if (cached && Date.now() - cached.at < SNAPSHOT_TTL_MS) return cached.promise;
  const promise = buildSnapshot(region);
  snapshots.set(region, { at: Date.now(), promise });
  // Неудачу не запоминаем: следующий фид попробует снова
  promise.catch(() => snapshots.delete(region));
  // Справочники (~10 МБ) не держим в памяти между прогонами
  setTimeout(() => snapshots.get(region)?.promise === promise && snapshots.delete(region), SNAPSHOT_TTL_MS).unref();
  return promise;
}

/** «Студии» → 0, «2-к.кв»/«2Е-к.кв» → 2; коттеджи и таунхаусы — не квартиры (false); неизвестное — null */
export function roomsOf(name) {
  const s = String(name ?? "");
  if (/коттедж|таунхаус/i.test(s)) return false;
  if (/^студ/i.test(s)) return 0;
  const m = s.match(/^(\d+)\s*Е?\s*-?\s*к/i);
  return m ? Number(m[1]) : null;
}

const FINISHING = {
  "без отделки": "Без отделки",
  "без стен": "Без отделки",
  подчистовая: "Предчистовая",
  чистовая: "Чистовая",
  "с ремонтом": "Чистовая",
  "с мягкой мебелью": "Под ключ",
  "с бытовой техникой": "Под ключ",
};

const num = (v) => (Number(v) > 0 ? Number(v) : null);

export function deadlineLabel(iso) {
  const m = /^(\d{4})-(\d{2})/.exec(iso ?? "");
  return m ? `${Math.ceil(Number(m[2]) / 3)} кв. ${m[1]}` : null;
}

export function normalizeTrendAgentLot(a, dict) {
  const rooms = roomsOf(dict.rooms.get(a.room)?.name);
  if (rooms === false || !a._id) return null;
  const block = dict.blocks.get(a.block_id);
  const city = dict.regions.get(block?.district)?.name ?? a.block_district_name ?? null;
  const street = [].concat(block?.address ?? a.block_address ?? [])[0]?.trim() || null;
  const [longitude, latitude] = block?.geometry?.coordinates ?? a.block_geometry?.coordinates ?? [];
  const plan = [].concat(a.plan ?? []).find((u) => /^https?:\/\//i.test(u));
  const building = String(a.building_name ?? "").trim();
  return {
    externalId: `ta-${a._id}`,
    exportedAt: dict.exportedAt,
    number: a.number != null ? String(a.number) : null,
    rooms,
    floor: a.floor ?? null,
    area: num(a.area_total),
    livingArea: num(a.area_rooms_total),
    kitchenArea: num(a.area_kitchen),
    price: num(a.price),
    // В выгрузке только квартиры в продаже
    status: "available",
    subject: /адыге|майкоп/i.test(city ?? "") ? "Республика Адыгея" : "Краснодарский край",
    locality: city,
    address: city && street ? `${/район|республика/i.test(city) ? city : `г. ${city}`}, ${street}` : null,
    latitude,
    longitude,
    complexName: block?.name ?? a.block_name ?? null,
    buildingName: building ? (/корпус|литер|дом/i.test(building) ? building : `Корпус ${building}`) : null,
    floorsTotal: a.floors ?? null,
    completionQuarter: deadlineLabel(a.building_deadline ?? dict.buildings.get(a.building_id)?.deadline),
    finishing: FINISHING[String(dict.finishings.get(a.finishing)?.name ?? "").toLowerCase()] ?? null,
    images: plan ? [{ url: plan, type: "plan" }] : [],
    buildingImage: null,
  };
}

export async function fetchTrendAgentFeed(url, snapshotOf = loadSnapshot) {
  const { region, blockId } = parseTrendAgentUrl(url) ?? {};
  if (!region || !blockId) throw new Error("в ссылке TrendAgent не указан ЖК (#block=…)");
  const dict = await snapshotOf(region);
  let raw;
  try {
    raw = await readFile(join(dict.dir, `${blockId}.ndjson`), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  const offers = raw.split("\n").filter(Boolean).map((l) => normalizeTrendAgentLot(JSON.parse(l), dict)).filter(Boolean);
  // Рендеры ЖК общие: обложку и галерею синхронизация собирает по всем лотам, хватит одного с планировкой
  const holder = offers.find((o) => o.images.length) ?? offers[0];
  const renders = (dict.blocks.get(blockId)?.renderer ?? []).filter((u) => /^https?:\/\//i.test(u));
  if (holder && renders.length) {
    holder.buildingImage = renders[0];
    holder.images = [...holder.images, ...renders.map((u) => ({ url: u, type: null }))];
  }
  return offers;
}

/** Корпус пишут по-разному («Толстого 26» и «26»): сверяем последнее число, номер и этаж */
const areaKey = (o) => {
  const house = String(o.buildingName ?? "").match(/(\d+)\D*$/)?.[1];
  return house && o.number && o.floor != null ? `${house}|${String(o.number).trim()}|${o.floor}` : null;
};

/**
 * Площадь для фидов, где застройщик её не отдаёт («Граф Толстой»): берём из TrendAgent ту же квартиру.
 * Цена и статус остаются от застройщика — они свежее. Неоднозначные совпадения пропускаем.
 * @returns {number} сколько лотов дополнено
 */
export function fillMissingAreas(offers, donors) {
  const index = (rows) => {
    const m = new Map();
    for (const o of rows) {
      const k = areaKey(o);
      if (k) m.set(k, m.has(k) ? null : o);
    }
    return m;
  };
  const own = index(offers);
  const other = index(donors);
  let filled = 0;
  for (const [k, o] of own) {
    const donor = other.get(k);
    if (!o || !donor?.area || o.area || (o.rooms != null && donor.rooms != null && o.rooms !== donor.rooms)) continue;
    o.area = donor.area;
    o.kitchenArea ??= donor.kitchenArea;
    filled += 1;
  }
  return filled;
}
