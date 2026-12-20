/**
 * Резервный источник фидов: node --test src/feedSource.test.mjs
 * Источники — настоящий локальный HTTP-сервер, админка — заглушка, которая помнит квартиры.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { backupProblem, loadWithBackup, matchBackupOffers } from "./feedSource.js";
import { isCompleteXml, parseFeedXml } from "./profitbaseFeed.js";
import { syncFeed } from "./syncFeed.js";
import { LiveGridClient } from "./livegridClient.js";

const offerXml = ({ id, n, price = 5_000_000, status = "AVAILABLE", area = 40 + n }) =>
  `<offer internal-id="${id}"><number>${n}</number><status>${status}</status><rooms>1</rooms><floor>2</floor>` +
  `<area><value>${area}</value></area><price><value>${price}</value></price><house><name>Корпус 1</name></house></offer>`;
const feedXml = (lots) => `<?xml version="1.0"?><realty-feed><offers>${lots.map(offerXml).join("")}</offers></realty-feed>`;
const lots = (count, prefix = "p", extra = {}) => Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i + 1}`, n: i + 1, ...extra }));

/** Отвечает заданным образом; возвращает load() — как fetchProfitbaseFeed, но без запрета локальных адресов */
async function withSources(routes, fn) {
  const hits = {};
  const server = createServer((req, res) => {
    hits[req.url] = (hits[req.url] ?? 0) + 1;
    const r = routes[req.url];
    if (!r) return res.writeHead(404).end();
    if (r === "drop") return req.socket.destroy();
    res.writeHead(r.status ?? 200, { "Content-Type": "application/xml" }).end(r.body ?? "");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const load = async (path) => {
    const res = await fetch(base + path);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    if (!isCompleteXml(xml)) throw new Error("файл оборван или это не XML");
    return parseFeedXml(xml);
  };
  try {
    return await fn({ load, sleep: async () => {} }, hits);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

/** Админка в памяти: настоящий buildApartmentPayload, остальное — запись в массив */
class FakeSite extends LiveGridClient {
  constructor(listings = []) {
    super("http://site.invalid", "e", "p");
    this.listings = listings;
    this.marks = [];
  }
  async ensureBlock() { return { id: 1 }; }
  async ensureBuilding() { return null; }
  async loadBlockListings() { return structuredClone(this.listings); }
  async markFeedSynced(_id, stats) { this.marks.push(stats); }
  async createListing(p) {
    const l = { id: this.listings.length + 1, status: p.status, price: p.price, apartment: { ...p.apartment } };
    this.listings.push(l);
    return l;
  }
  async updateListing(id, p) {
    const l = this.listings.find((x) => x.id === id);
    Object.assign(l, { status: p.status ?? l.status, price: p.price ?? l.price });
  }
  shown() { return this.listings.filter((l) => l.status === "ACTIVE" || l.status === "RESERVED").length; }
}

const FEED = { id: 7, regionId: 1, name: "ЖК", feed_url: "/main", backup_feed_url: "/backup" };
async function firstRun(count = 30) {
  const site = new FakeSite();
  const state = { feeds: {} };
  await withSources({ "/main": { body: feedXml(lots(count)) } }, (o) => syncFeed(FEED, site, state, "ЖК", o));
  assert.equal(site.shown(), count);
  return { site, state };
}

test("целый файл и обрыв", () => {
  const full = feedXml(lots(3));
  assert.equal(isCompleteXml(full), true);
  assert.equal(isCompleteXml(`${full}\n<!-- generated -->\n`), true);
  assert.equal(isCompleteXml(full.slice(0, -40)), false);
  assert.equal(isCompleteXml("Service unavailable"), false);
  assert.equal(isCompleteXml("<offers/>"), true);
});

test("основной работает — резерв не запрашивается", async () => {
  await withSources({ "/main": { body: feedXml(lots(3)) }, "/backup": { body: feedXml(lots(3)) } }, async (o, hits) => {
    const r = await loadWithBackup({ url: "/main", backupUrl: "/backup" }, o);
    assert.equal(r.source, "primary");
    assert.equal(hits["/backup"], undefined);
  });
});

const BROKEN = {
  "ошибка 500": { status: 500 },
  "обрыв соединения": "drop",
  "пустой фид": { body: "<realty-feed><offers></offers></realty-feed>" },
  "страница-заглушка вместо XML": { body: "<html><body>Ведутся работы</body></html>" },
  "оборванный XML": { body: feedXml(lots(30)).slice(0, 2000) },
  "урезан до 5 из 30": { body: feedXml(lots(5)) },
};

for (const [name, main] of Object.entries(BROKEN)) {
  test(`основной негоден (${name}) → цены из резерва, ничего не снято и не задвоено`, async () => {
    const { site, state } = await firstRun();
    // Другая выгрузка того же ЖК: свои номера лотов, одна квартира продана, у всех новая цена, плюс новый лот
    const b = [...lots(30, "other-", { price: 6_000_000 }), { id: "other-new", n: 99, price: 1 }];
    b[0].status = "SOLD";
    await withSources({ "/main": main, "/backup": { body: feedXml(b) } }, (o) => syncFeed(FEED, site, state, "ЖК", o));
    assert.equal(site.listings.length, 30, "новых объявлений нет");
    assert.equal(site.shown(), 29, "снята только проданная");
    assert.ok(site.listings.every((l) => l.price === 6_000_000));
    const mark = site.marks.at(-1);
    assert.equal(mark.source, "backup");
    assert.equal(mark.status, "ok");
    assert.match(mark.errorMessage, /резервного фида/);
    assert.equal(state.lastGood["ЖК"].total, 30);
  });

  test(`негодны оба (${name}) → квартиры остаются как были`, async () => {
    const { site, state } = await firstRun();
    const before = structuredClone(site.listings);
    await withSources({ "/main": main, "/backup": { status: 503 } }, (o) => syncFeed(FEED, site, state, "ЖК", o)).catch((e) => {
      assert.equal(e.name, "FeedUnavailableError");
      assert.match(e.message, /резервный фид: HTTP 503/);
    });
    assert.deepEqual(site.listings, before);
  });
}

test("основной вернулся: снова полный прогон, проданное снимается", async () => {
  const { site, state } = await firstRun();
  await withSources({ "/main": { status: 500 }, "/backup": { body: feedXml(lots(30, "x")) } }, (o) => syncFeed(FEED, site, state, "ЖК", o));
  await withSources({ "/main": { body: feedXml(lots(28)) } }, (o) => syncFeed(FEED, site, state, "ЖК", o));
  assert.equal(site.listings.length, 30);
  assert.equal(site.shown(), 28);
  assert.equal(site.marks.at(-1).source, "primary");
});

test("резерв от другого ЖК или с массовой продажей не принимается", async () => {
  for (const extra of [{ area: 90 }, { status: "SOLD" }]) {
    const { site, state } = await firstRun();
    await assert.rejects(
      withSources({ "/main": { status: 500 }, "/backup": { body: feedXml(lots(30, "z", extra)) } }, (o) => syncFeed(FEED, site, state, "ЖК", o)),
      /другого ЖК|не похоже на правду/,
    );
    assert.equal(site.shown(), 30);
  }
});

test("резерв не возвращает на сайт проданную квартиру", () => {
  const listings = [{ id: 1, status: "SOLD", apartment: { buildingName: "1", number: "1", areaTotal: "41" } }];
  const offers = [{ externalId: "a", buildingName: "1", number: "1", area: 41 }];
  assert.equal(matchBackupOffers(offers, { a: { listingId: 1 } }, listings).size, 0);
  assert.match(backupProblem(offers, {}, listings, 0.6), /сверить резерв не с чем/);
});
