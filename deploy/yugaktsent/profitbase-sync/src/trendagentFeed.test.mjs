import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deadlineLabel, fetchTrendAgentFeed, fillMissingAreas, isTrendAgentUrl, parseTrendAgentUrl, roomsOf, splitByBlock, streamJsonArray } from "./trendagentFeed.js";
import { syncFeed } from "./syncFeed.js";

const ID = "61a4d67ed625d04c237f19b2";
const URL_ = `https://dataout.trendagent.ru/krasnodar/apartments.json#block=${ID}`;
const cut = (s, n) => { const b = Buffer.from(s); const out = []; for (let i = 0; i < b.length; i += n) out.push(b.subarray(i, i + n)); return out; };
const all = async (it) => { const r = []; for await (const x of it) r.push(x); return r; };

test("ссылка: ЖК из #block, чужие хосты и кривые id не принимаются", () => {
  assert.deepEqual(parseTrendAgentUrl(URL_), { region: "krasnodar", blockId: ID });
  assert.equal(isTrendAgentUrl("https://pb1.profitbase.ru/x.xml"), false);
  assert.equal(parseTrendAgentUrl("https://dataout.trendagent.ru/krasnodar/apartments.json#block=../../etc").blockId, null);
});

test("поток: объекты целы при любом размере куска, скобки и кавычки в строках не мешают", async () => {
  const rows = [{ a: 'скобка } и "кавычка" \\' }, { b: { c: [1, { d: "]" }] } }, { e: "ёж" }];
  for (const n of [1, 3, 7, 1000]) assert.deepEqual(await all(streamJsonArray(cut(JSON.stringify(rows), n))), rows);
});

test("поток: оборванный файл — ошибка", async () => {
  await assert.rejects(all(streamJsonArray(cut('[{"a":1},{"b":', 4))), /оборвана/);
  await assert.rejects(all(streamJsonArray(cut('[{"a":1}', 4))), /оборвана/);
});

test("комнатность, срок сдачи", () => {
  assert.deepEqual(["Студии", "2-к.кв", "3Е-к.кв", "Таунхаусы", "Своб. план."].map(roomsOf), [0, 2, 3, false, null]);
  assert.equal(deadlineLabel("2027-06-30T12:00:00.000Z"), "2 кв. 2027");
});

test("лоты ЖК: форма как у остальных фидов, рендеры у одного лота", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ta-"));
  try {
    const lot = { _id: "x1", block_id: ID, room: "r2", finishing: "f1", number: 12, floor: 3, floors: 9, area_total: 41.7, price: 5000000, building_name: "26", building_deadline: "2027-12-31T12:00:00.000Z", plan: ["https://cdn/p.png"] };
    const stats = await splitByBlock(cut(JSON.stringify([lot, { ...lot, _id: "x2", room: "r9" }, { ...lot, block_id: "../x" }]), 50), dir);
    assert.deepEqual(stats, { total: 2, blocks: 1 });
    assert.equal((await readFile(join(dir, `${ID}.ndjson`), "utf8")).trim().split("\n").length, 2);
    const snap = {
      dir, exportedAt: "E1",
      blocks: new Map([[ID, { name: "Лучи", district: "d", address: ["ул Мира"], geometry: { coordinates: [37.3, 44.9] }, renderer: ["https://cdn/1.png", "https://cdn/2.png"] }]]),
      buildings: new Map(), regions: new Map([["d", { name: "Анапа" }]]),
      rooms: new Map([["r2", { name: "2-к.кв" }], ["r9", { name: "Коттеджи" }]]), finishings: new Map([["f1", { name: "Подчистовая" }]]),
    };
    const [o, ...rest] = await fetchTrendAgentFeed(URL_, async () => snap);
    assert.equal(rest.length, 0);
    assert.equal(o.address, "г. Анапа, ул Мира");
    assert.equal(o.latitude, 44.9);
    assert.equal(o.finishing, "Предчистовая");
    assert.equal(o.buildingName, "Корпус 26");
    assert.equal(o.images.length, 3);
    assert.equal(o.buildingImage, "https://cdn/1.png");
    assert.deepEqual(await fetchTrendAgentFeed(URL_.replace("61a4", "71a4"), async () => snap), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("площадь: только однозначные совпадения по дому, номеру и этажу", () => {
  const f = [
    { buildingName: "Толстого 26", number: "209", floor: 2, rooms: 2, area: null },
    { buildingName: "Толстого 27", number: "209", floor: 2, rooms: 1, area: null },
    { buildingName: "Толстого 26", number: "301", floor: 3, rooms: 1, area: 40 },
  ];
  const n = fillMissingAreas(f, [
    { buildingName: "Корпус 26", number: "209", floor: 2, rooms: 2, area: 102.3 },
    { buildingName: "Корпус 27", number: "209", floor: 2, rooms: 3, area: 55 },
    { buildingName: "Корпус 26", number: "301", floor: 3, rooms: 1, area: 35.7 },
  ]);
  assert.equal(n, 1);
  assert.deepEqual(f.map((o) => o.area), [102.3, null, 40]);
});

test("тот же выпуск TrendAgent второй раз не пишется, по кнопке — пишется", async () => {
  const calls = { created: 0, updated: 0, marked: 0 };
  const lg = {
    blocksByName: new Map(),
    ensureBlock: async () => ({ id: 1 }), ensureBuilding: async () => null, loadBlockListings: async () => [],
    blockLocation: async () => ({}), setBlockLocation: async () => {},
    buildApartmentPayload: () => ({ apartment: {} }),
    createListing: async () => ({ id: ++calls.created }), updateListing: async () => { calls.updated += 1; },
    markFeedSynced: async () => { calls.marked += 1; },
  };
  const state = { feeds: {} };
  const load = async () => [{ externalId: "ta-1", exportedAt: "E1", number: "1", area: 30, price: 1, status: "available", images: [] }];
  const cfg = { id: 7, regionId: 9, name: "ТА", feed_url: URL_, media: "remote" };
  await syncFeed(cfg, lg, state, "ТА", { load });
  assert.equal(calls.created, 1);
  assert.equal((await syncFeed(cfg, lg, state, "ТА", { load })).unchanged, true);
  assert.equal(calls.updated, 0);
  await syncFeed({ ...cfg, force: true }, lg, state, "ТА", { load });
  assert.equal(calls.updated, 1);
  assert.equal(calls.marked, 3);
});

test("ЖК исчез из целого выпуска — его квартиры сняты, чужие в том же ЖК остались", async () => {
  const hidden = [];
  const lg = {
    blocksByName: new Map(), ensureBlock: async () => ({ id: 1 }), hideListing: async (id) => hidden.push(id),
    loadBlockListings: async () => [{ id: 5, status: "ACTIVE" }, { id: 6, status: "ACTIVE" }, { id: 7, status: "SOLD" }],
  };
  const cfg = { id: 7, regionId: 9, name: "ТА", feed_url: URL_ };
  const state = () => ({ feeds: { 7: { "ta-1": { listingId: 5 }, "ta-2": { listingId: 7 } } } });
  const sleep = async () => {};
  await assert.rejects(syncFeed(cfg, lg, state(), "7", { load: async () => [], sleep }));
  assert.deepEqual(hidden, [5]);
  // Сбой сети — не повод снимать
  await assert.rejects(syncFeed(cfg, lg, state(), "7", { load: async () => { throw new Error("HTTP 500"); }, sleep }));
  assert.deepEqual(hidden, [5]);
});

test("TrendAgent в резервной ссылке: площадь дополняет, цену и статус при сбое не подменяет", async () => {
  const created = [];
  const covers = [];
  const lg = {
    blocksByName: new Map(), ensureBlock: async () => ({ id: 1 }), ensureBuilding: async () => null, loadBlockListings: async () => [],
    buildApartmentPayload: (o) => (o.area ? { price: o.price, status: o.status, apartment: { areaTotal: o.area } } : null),
    createListing: async (p) => { created.push(p); return { id: created.length }; },
    blockCoverUrl: async () => null, uploadRemoteImage: async (u) => { covers.push(u); return "/uploads/c.png"; }, setBlockCover: async () => {},
  };
  const own = [{ externalId: "1", buildingName: "Толстого 26", number: "209", floor: 2, price: 10, status: "reserved", area: null, images: [{ url: "https://dev/p.png", type: "plan" }] }];
  const donor = [{ externalId: "ta-1", buildingName: "Корпус 26", number: "209", floor: 2, price: 9, status: "available", area: 102.3, buildingImage: "https://cdn/r.png", images: [{ url: "https://cdn/r.png", type: null }] }];
  const cfg = { regionId: 9, name: "Граф", feed_url: "https://dev/x.xml", backup_feed_url: URL_, media: "remote" };
  await syncFeed(cfg, lg, { feeds: {} }, "Граф", { load: async (u) => (u === URL_ ? donor : own) });
  assert.deepEqual(created.map((p) => [p.price, p.status, p.apartment.areaTotal]), [[10, "reserved", 102.3]]);
  assert.equal(created[0].apartment.planUrl, "https://dev/p.png");
  assert.deepEqual(covers, ["https://cdn/r.png"]);
  await assert.rejects(syncFeed(cfg, lg, { feeds: {} }, "Граф", { load: async (u) => { if (u === URL_) return donor; throw new Error("HTTP 500"); }, sleep: async () => {} }));
  assert.equal(created.length, 1);
});
