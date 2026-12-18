import test from "node:test";
import assert from "node:assert/strict";
import { parseFeedXml } from "./profitbaseFeed.js";
import { isDomixXml, subjectFromAddress } from "./domixFeed.js";

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<realty-feed xmlns="http://webmaster.yandex.ru/schemas/feed/realty/2010-06" type="domix_xml">
  <offer internal-id="a-1">
    <category>квартира</category>
    <location><address>Анапа, с. Супсех, ул. Ленина, 1</address><latitude>44.86</latitude><longitude>37.36</longitude></location>
    <price><value>8630000</value><currency>RUB</currency></price>
    <area><value>60.8</value><unit>кв. м</unit></area>
    <living-space><value>27.2</value></living-space>
    <kitchen-space><value>15</value></kitchen-space>
    <image tag="plan">https://example.test/plan.png</image>
    <rooms>2</rooms><floor>2</floor><floors-total>18</floors-total>
    <apartment-number>433</apartment-number>
    <project>ЖК Хозяин морей</project>
    <building><state>unfinished</state><liter>1.1 Литер 1</liter><decoration>Предчистовая</decoration></building>
  </offer>
  <offer internal-id="a-2"><category>кладовая</category><price><value>500000</value></price><area><value>4</value></area><project>ЖК Хозяин морей</project></offer>
  <offer internal-id="a-3"><category>машиноместо</category><price><value>900000</value></price><project>ЖК Хозяин морей</project></offer>
  <offer internal-id="a-4">
    <category>квартира</category>
    <location><address>Краснодарский край, г. Краснодар, ул. Мира</address></location>
    <price><value>5000000</value></price><area><value>30</value></area><rooms>1</rooms>
    <image tag="plan">barsa_4b_etaj2_kv10_36.40-1.png</image>
    <project>ЖК Патрики</project><building><liter>Л3</liter></building>
  </offer>
</realty-feed>`;

test("Domix: формат узнаётся по type=domix_xml", () => {
  assert.equal(isDomixXml(xml), true);
  assert.equal(isDomixXml('<realty-feed type="profitbase_xml">'), false);
});

test("Domix: на сайт только квартиры, поля ЖК/литера/номера/отделки", () => {
  const offers = parseFeedXml(xml);
  assert.equal(offers.length, 2);
  const [a, b] = offers;
  assert.equal(a.externalId, "a-1");
  assert.equal(a.number, "433");
  assert.equal(a.rooms, 2);
  assert.equal(a.area, 60.8);
  assert.equal(a.kitchenArea, 15);
  assert.equal(a.price, 8630000);
  assert.equal(a.complexName, "Хозяин морей");
  assert.equal(a.buildingName, "1.1 Литер 1");
  assert.equal(a.finishing, "Предчистовая");
  assert.equal(a.status, "available");
  assert.equal(a.subject, "Краснодарский край");
  assert.equal(a.locality, "Анапа");
  assert.deepEqual(a.images, [{ url: "https://example.test/plan.png", type: "plan" }]);
  assert.equal(b.buildingName, "Литер Л3");
  assert.equal(b.locality, "Краснодар");
});

test("Domix: регион по адресу — Крым и Ростов чужие", () => {
  assert.equal(subjectFromAddress("Ялта, Республика Крым, ул. Кирова"), "Республика Крым");
  assert.equal(subjectFromAddress("Ростов-на-Дону, Новочеркасское ш."), "Ростовская область");
  assert.equal(subjectFromAddress("354055, Краснодарский край, Сочи"), "Краснодарский край");
});

test("ошибка по лоту в статусе фида читается, а не [object Object]", async () => {
  const { lotErrorText } = await import("./syncFeed.js");
  const t = lotErrorText({ externalId: "abc", error: "HTTP 400 планировка" }, 3);
  assert.equal(t, "Ошибок: 3. HTTP 400 планировка (лот abc)");
  assert.equal(lotErrorText("просто текст"), "просто текст");
});

test("Domix: планировка без адреса (только имя файла) отбрасывается, квартира остаётся", () => {
  const offers = parseFeedXml(xml);
  const a4 = offers.find((o) => o.externalId === "a-4");
  assert.ok(a4);
  assert.equal(a4.images.length, 0);
  assert.equal(offers.find((o) => o.externalId === "a-1").images.length, 1);
});
