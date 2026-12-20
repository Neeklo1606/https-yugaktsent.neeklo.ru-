import { test } from "node:test";
import assert from "node:assert/strict";
import { commonAddress, commonPoint, syncLocation } from "./syncFeed.js";

const at = (address, latitude = null, longitude = null) => ({ address, latitude, longitude });

test("адрес ЖК: общая часть без домов и литеров", () => {
  assert.equal(commonAddress([at("Краснодар, ст. Северская, ул. Западная, 4"), at("Краснодар, ст. Северская, ул. Западная, 1")]), "Краснодар, ст. Северская, ул. Западная");
  assert.equal(commonAddress([at("Краснодар, пос. Знаменский, ул. Природная,, 23"), at("Краснодар, пос. Знаменский, ул. Природная,, 14")]), "Краснодар, пос. Знаменский, ул. Природная");
  assert.equal(commonAddress([at("Краснодар, ул. Сормовская., литер 1.4"), at("Краснодар, ул. Сормовская., 1.5")]), "Краснодар, ул. Сормовская");
  assert.equal(commonAddress([at("Краснодар, ул. Природная, 10Б")]), "Краснодар, ул. Природная, 10Б");
});

test("адрес ЖК: данных мало или они расходятся — не выдумываем", () => {
  assert.equal(commonAddress([]), null);
  assert.equal(commonAddress([at(null), at("Анапа, ул. Мира")]), null);
  assert.equal(commonAddress([at("Анапа, ул. Мира"), at("Анапа, ул. Ленина")]), null);
});

test("точка на карте: только одна на весь фид", () => {
  assert.deepEqual(commonPoint([at("", 45.07, 39.13), at("", 45.07, 39.13)]), { latitude: 45.07, longitude: 39.13 });
  assert.equal(commonPoint([at("", 45.07, 39.13), at("", 45.08, 39.13)]), null);
  assert.equal(commonPoint([at("")]), null);
  assert.equal(commonPoint([]), null);
});

test("заполняет только пустые поля", async () => {
  const offers = [at("Краснодар, ул. Мира, 1", 45.07, 39.13), at("Краснодар, ул. Мира, 2", 45.07, 39.13)];
  const run = async (current) => {
    let patch = null;
    const r = await syncLocation({ blockLocation: async () => current, setBlockLocation: async (_id, p) => (patch = p) }, 1, offers);
    return { r, patch };
  };
  assert.deepEqual(await run({ address: null, latitude: null, longitude: null }), { r: "filled", patch: { address: "Краснодар, ул. Мира", latitude: 45.07, longitude: 39.13 } });
  assert.deepEqual(await run({ address: "Вручную", latitude: null, longitude: null }), { r: "filled", patch: { latitude: 45.07, longitude: 39.13 } });
  assert.deepEqual(await run({ address: "Вручную", latitude: "44.1", longitude: "38.1" }), { r: "kept", patch: null });
});
